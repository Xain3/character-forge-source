"""User-configured OpenAI-compatible providers.

Each saved provider is registered like a built-in one, so model selection,
validation, snapshots and the worker use the same paths. A key is only resolved
for the provider's own saved destination.
"""
import asyncio
import base64
import hashlib
import json
from contextlib import ExitStack

import httpx

from . import endpoint_policy, provider_credentials, providers
from .db import records
from .model_catalog import register_catalog_provider, unregister_catalog_provider
from .model_resolution import (
    IMAGE_EDITING,
    IMAGE_GENERATION,
    TEXT_OUTPUT,
    TEXT_WITH_IMAGE_INPUT,
    ProviderSpec,
    is_custom_provider_id,
    register_provider,
    registered_providers,
    unregister_provider,
)

KIND = 'custom_provider'
NO_AUTH = 'no-authentication'
PATHS = {
    TEXT_OUTPUT: '/chat/completions',
    TEXT_WITH_IMAGE_INPUT: '/chat/completions',
    IMAGE_GENERATION: '/images/generations',
    IMAGE_EDITING: '/images/edits',
}
CAPABILITY_FLAGS = {
    TEXT_OUTPUT: 'text_output',
    TEXT_WITH_IMAGE_INPUT: 'image_input',
    IMAGE_GENERATION: 'text_to_image',
    IMAGE_EDITING: 'image_editing',
}
# Only parameters common to OpenAI-compatible image APIs, without defaults.
IMAGE_PARAMETERS = {
    'n': {'type': 'integer', 'minimum': 1, 'maximum': 4},
    'size': {'type': 'string', 'pattern': r'auto|[1-9][0-9]{1,4}x[1-9][0-9]{1,4}'},
}


def destination(config):
    """A safe fingerprint of where a request goes, for snapshots and credential binding."""
    return hashlib.sha256(f"{config['network']}\n{config['base_url']}".encode()).hexdigest()[:16]


def endpoint_label(base_url):
    url = httpx.URL(base_url)
    return f"{url.scheme}://{url.netloc.decode('ascii')}"


def operation_models(config):
    models = {}
    if config.get('text_model'):
        models[TEXT_OUTPUT] = config['text_model']
        if config.get('text_image_input'):
            models[TEXT_WITH_IMAGE_INPUT] = config['text_model']
    if config.get('generation_model'):
        models[IMAGE_GENERATION] = config['generation_model']
    if config.get('editing_model'):
        models[IMAGE_EDITING] = config['editing_model']
    return models


def capability_status(item, operation):
    """Only explicit operation metadata can confirm a route. Modalities can rule it out."""
    flags = item.get('capabilities')
    flags = flags if isinstance(flags, dict) else {}
    evidence = [flags.get(CAPABILITY_FLAGS[operation]), flags.get(operation)]
    endpoints = item.get('supported_endpoints')
    if isinstance(endpoints, list) and endpoints and all(isinstance(e, str) and e.startswith('/') for e in endpoints):
        route = PATHS[operation]
        if route in endpoints or '/v1' + route in endpoints:
            if operation != TEXT_WITH_IMAGE_INPUT:
                evidence.append(True)
        elif any(e in (path, '/v1' + path) for e in endpoints for path in PATHS.values()):
            evidence.append(False)
    architecture = item.get('architecture')
    if isinstance(architecture, dict):
        for direction, modality in (
            ('input', 'image' if operation in (IMAGE_EDITING, TEXT_WITH_IMAGE_INPUT) else 'text'),
            ('output', 'image' if operation in (IMAGE_GENERATION, IMAGE_EDITING) else 'text'),
        ):
            values = architecture.get(direction + '_modalities')
            if isinstance(values, list) and values and all(isinstance(v, str) for v in values):
                if modality not in values:
                    evidence.append(False)
    if operation == TEXT_WITH_IMAGE_INPUT and flags.get('text_output') is False:
        return 'unsupported'
    if any(value is False for value in evidence):
        return 'unsupported'
    return 'supported' if any(value is True for value in evidence) else 'unknown'


def supports_operation(config, operation):
    return config.get('verification', {}).get(operation) != 'unsupported'


def catalog_entry(config):
    models = {}
    for operation, model_id in operation_models(config).items():
        model = models.setdefault(model_id, {
            'id': model_id, 'label': model_id, 'status': 'current', 'active': True,
            'capabilities': dict.fromkeys(CAPABILITY_FLAGS.values(), False), 'parameters': {},
        })
        model['capabilities'][CAPABILITY_FLAGS[operation]] = supports_operation(config, operation)
        if operation in (IMAGE_GENERATION, IMAGE_EDITING):
            model['parameters'] = IMAGE_PARAMETERS
    return {
        'name': config['name'],
        'default_model': config.get('generation_model') or config.get('editing_model') or None,
        'models': list(models.values()),
        'custom_model_parameters': {},
    }


def _status_error(name, status):
    if status in (401, 403):
        return f'{name} rejected the API key (HTTP {status}). Update it in advanced provider settings.'
    if status == 404:
        return f'{name} returned HTTP 404. Check the base URL and model identifier.'
    if status == 429:
        return f'{name} is rate limiting requests (HTTP 429). Try again later.'
    return f'{name} request failed (HTTP {status}). Check the model and request settings.'


def request(config, key, method, path, **options):
    headers = {'Authorization': 'Bearer ' + key} if config['auth'] == 'api_key' else {}
    return endpoint_policy.send(
        method, config['base_url'], path, config['network'], headers=headers, **options
    )


def chat(config, target, payload):
    try:
        status, body = request(
            config, target.credential, 'POST', PATHS[TEXT_OUTPUT], json=payload,
            max_bytes=1_000_000, timeout=120,
        )
    except endpoint_policy.EndpointError as exc:
        raise providers.ProviderError(str(exc)) from None
    if status >= 400:
        raise providers.ProviderError(_status_error(config['name'], status))
    return providers.chat_suggestion(body)


def generate_images(config, target, snapshot, progress, cancelled):
    name = config['name']
    payload = {
        **snapshot['card']['parameters'], 'model': target.model_id,
        'prompt': providers.reference_prompt(snapshot['prompt'], snapshot['references']),
        'response_format': 'b64_json',
    }
    if payload.get('size') == 'auto':
        del payload['size']
    refs = snapshot['references']
    progress(f'Generating image with {name}; this provider does not report percentage progress.', None)
    limits = {'max_bytes': 100_000_000, 'timeout': 600}
    with ExitStack() as stack:
        files = []
        for ref in refs:
            stream = stack.enter_context((providers.DATA / 'assets' / ref['path']).open('rb'))
            mime_type = providers.reference_mime_type(stream)
            filename = ref['role'] + '.' + mime_type.removeprefix('image/')
            files.append(('image' if len(refs) == 1 else 'image[]', (filename, stream, mime_type)))

        def send(body):
            if refs:
                data = {key: str(value) for key, value in body.items()}
                return request(config, target.credential, 'POST', PATHS[IMAGE_EDITING], data=data, files=files, **limits)
            return request(config, target.credential, 'POST', PATHS[IMAGE_GENERATION], json=body, **limits)

        status, body = send(payload)
        # Some compatible servers always return base64 and reject the option. Nothing was generated.
        if status == 400 and b'response_format' in body:
            del payload['response_format']
            status, body = send(payload)
    if cancelled():
        raise providers.Cancelled()
    if status >= 400:
        raise providers.ProviderError(_status_error(name, status))
    try:
        images = [base64.b64decode(item['b64_json'], validate=True) for item in json.loads(body)['data']]
    except (ValueError, KeyError, TypeError, RecursionError):
        images = []
    if not images:
        # Image URLs chosen by the server are never fetched.
        raise providers.ProviderError(
            f'{name} returned no supported image data. The server must return b64_json images.'
        )
    return images


def check_connection(config, key):
    """List models, which never generates content or incurs generation charges."""
    status, body = request(config, key, 'GET', '/models', max_bytes=5_000_000, timeout=15)
    name = config['name']
    if status >= 400:
        if status == 404:
            raise endpoint_policy.EndpointError(
                'The server has no /models endpoint here. Check that the base URL includes the API path, such as /v1.'
            )
        raise endpoint_policy.EndpointError(_status_error(name, status))
    try:
        items = json.loads(body)['data']
        listed = [item['id'] for item in items]
        available = [
            item for item in listed
            if isinstance(item, str) and 0 < len(item) <= 256 and not (key and key in item)
        ]
    except (ValueError, KeyError, TypeError, RecursionError):
        raise endpoint_policy.EndpointError(
            'The server did not return an OpenAI-compatible model list. Check the base URL.'
        ) from None
    configured = dict.fromkeys(operation_models(config).values())
    return {
        'verification': {
            operation: capability_status(next((item for item in items if item['id'] == model), {}), operation)
            for operation, model in operation_models(config).items()
        },
        'models': available[:200],
        'missing_models': [model for model in configured if model not in available],
    }


def provider_spec(config):
    provider_id, name = config['id'], config['name']
    models = {op: model for op, model in operation_models(config).items() if supports_operation(config, op)}
    disabled = None if config['enabled'] else f'{name} is disabled. Enable it in advanced provider settings.'

    def credential():
        if disabled:
            return None, disabled
        if config['auth'] == 'none':
            return NO_AUTH, None
        key = provider_credentials.get(provider_id, destination(config))
        if key:
            return key, None
        return None, f'Add an API key for {name} in advanced provider settings.'

    def endpoint(operation, _options):
        if operation not in models:
            return None, f'{name} has no model for {operation.replace("_", " ")}.'
        try:
            base = endpoint_policy.normalize_base_url(config['base_url'], config['network'])
        except endpoint_policy.EndpointError as exc:
            return None, str(exc)
        return httpx.URL(base + PATHS[operation]), None

    async def text_adapter(target, body):
        payload = {
            'model': target.model_id,
            'messages': providers.chat_messages(body),
            'max_tokens': body.get('max_completion_tokens', 8192),
        }
        return await asyncio.to_thread(chat, config, target, payload)

    def image_adapter(target, snapshot, progress, cancelled):
        return generate_images(config, target, snapshot, progress, cancelled)

    return ProviderSpec(
        id=provider_id,
        name=name,
        operations=frozenset(models),
        credential_resolver=credential,
        endpoint_resolver=endpoint,
        text_adapter=text_adapter,
        image_adapter=image_adapter,
        reserved_image_parameters=frozenset({'model', 'prompt', 'image', 'image[]', 'response_format'}),
        custom=True,
        unavailable_reason=disabled,
        operation_models=models,
        provenance={
            'name': name,
            'connection_type': config['connection_type'],
            'network': config['network'],
            'endpoint': endpoint_label(config['base_url']),
            'destination': destination(config),
        },
    )


def load(s):
    return [{'id': row.id, **row.body} for row in records(s, KIND)]


def sync_registry(session_factory):
    """Register saved providers. Call after changes and before the worker generates."""
    with session_factory() as s:
        configs = load(s)
    for config in configs:
        register_catalog_provider(config['id'], catalog_entry(config))
        register_provider(provider_spec(config))
    saved = {config['id'] for config in configs}
    for spec in registered_providers():
        if is_custom_provider_id(spec.id) and spec.id not in saved:
            unregister_provider(spec.id)
            unregister_catalog_provider(spec.id)
