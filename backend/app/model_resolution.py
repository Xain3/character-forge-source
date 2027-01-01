"""Shared provider registry, model resolution, capability checks, and safe UI inventory."""
from copy import deepcopy
from dataclasses import dataclass, field
from ipaddress import ip_address
import os
import re
from typing import Any, Callable, Literal

import httpx

from .db import Record, records
from .model_catalog import (
    catalog_provider,
    model_metadata,
    parameter_definitions,
    validate_parameters,
)

Operation = Literal['text_output', 'text_with_image_input', 'image_generation', 'image_editing']

TEXT_OUTPUT: Operation = 'text_output'
TEXT_WITH_IMAGE_INPUT: Operation = 'text_with_image_input'
IMAGE_GENERATION: Operation = 'image_generation'
IMAGE_EDITING: Operation = 'image_editing'

TEXT_OPERATIONS: frozenset[str] = frozenset({TEXT_OUTPUT, TEXT_WITH_IMAGE_INPUT})
IMAGE_OPERATIONS: frozenset[str] = frozenset({IMAGE_GENERATION, IMAGE_EDITING})
ALL_OPERATIONS: frozenset[str] = TEXT_OPERATIONS | IMAGE_OPERATIONS

GOOGLE_MODELS = httpx.URL('https://generativelanguage.googleapis.com/v1beta/models')
OPENAI_API_BASE = 'https://api.openai.com/v1'
VALID_REASONING_EFFORTS = ('', 'none', 'low')
CUSTOM_PROVIDER_ID = re.compile(r'custom-[0-9a-f]{12}')


class ResolutionError(ValueError):
    """Base error for provider or model resolution failures."""


class ProviderUnavailableError(ResolutionError):
    """Provider is disabled, unconfigured, missing credentials, or has an invalid endpoint."""


class UnsupportedOperationError(ResolutionError):
    """Resolved provider, model, or workflow cannot perform the requested operation."""


@dataclass(frozen=True)
class ResolvedTarget:
    provider_id: str
    operation: Operation
    model_id: str | None
    workflow: dict[str, Any] | None
    capabilities: dict[str, Any]
    parameters: dict[str, Any]
    model_metadata: dict[str, Any] | None
    source: str
    endpoint: httpx.URL | None = None
    credential: str | None = field(default=None, repr=False)
    options: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class ProviderSpec:
    id: str
    name: str
    operations: frozenset[str]
    requires_model_id: bool = True
    uses_workflows: bool = False
    default_model_env: str | None = None
    studio_model_setting: str | None = None
    catalog_fallback_default: str | None = None
    credential_resolver: Callable[[], tuple[str | None, str | None]] = lambda: (None, None)
    endpoint_resolver: Callable[[str, dict[str, Any]], tuple[httpx.URL | None, str | None]] = (
        lambda _op, _opts: (None, None)
    )
    text_adapter: Callable[..., Any] | None = None
    image_adapter: Callable[..., Any] | None = None
    reference_role_limits: dict[str, int] | None = None
    reserved_image_parameters: frozenset[str] = frozenset()
    # User-configured providers (see custom_providers).
    custom: bool = False
    unavailable_reason: str | None = None
    operation_models: dict[str, str] = field(default_factory=dict)
    provenance: dict[str, str] = field(default_factory=dict)


def validate_endpoint_url(
    raw_url: str,
    *,
    allow_http_loopback: bool = True,
    allow_non_loopback_http: bool = False,
    label: str = 'Provider URL',
) -> httpx.URL:
    try:
        url = httpx.URL(raw_url)
    except (httpx.InvalidURL, ValueError) as exc:
        raise ProviderUnavailableError(f'{label} is not a valid HTTP or HTTPS URL.') from exc
    if (
        url.scheme not in ('http', 'https')
        or not url.host
        or url.userinfo
        or url.query
        or url.fragment
    ):
        raise ProviderUnavailableError(
            f'{label} must be an HTTP or HTTPS URL without embedded credentials, query, or fragment.'
        )
    if url.scheme == 'http' and not allow_non_loopback_http:
        is_loopback = url.host == 'localhost'
        if not is_loopback:
            try:
                is_loopback = ip_address(url.host).is_loopback
            except ValueError:
                is_loopback = False
        if not (allow_http_loopback and is_loopback):
            raise ProviderUnavailableError(f'{label} must use HTTPS except on localhost or loopback.')
    return url


def _google_credential() -> tuple[str | None, str | None]:
    key = os.getenv('GEMINI_API_KEY', '').strip()
    if not key:
        return None, 'Set GEMINI_API_KEY on the backend to use Google Gemini.'
    return key, None


def _google_image_adapter(target, snapshot, progress, cancelled):
    from .gemini import generate

    return generate(target, snapshot, progress, cancelled)


async def _google_text_adapter(target, request):
    from .gemini import write

    return await write(target, request)


def _openai_credential() -> tuple[str | None, str | None]:
    key = os.getenv('OPENAI_API_KEY', '').strip()
    if not key:
        return None, 'OpenAI is not configured. Add OPENAI_API_KEY to the backend environment.'
    return key, None


def _openai_endpoint(operation: str, _options: dict[str, Any]) -> tuple[httpx.URL | None, str | None]:
    base = httpx.URL(OPENAI_API_BASE)
    if operation in TEXT_OPERATIONS:
        return base.copy_with(path=base.path.rstrip('/') + '/chat/completions'), None
    if operation == IMAGE_EDITING:
        return base.copy_with(path=base.path.rstrip('/') + '/images/edits'), None
    if operation == IMAGE_GENERATION:
        return base.copy_with(path=base.path.rstrip('/') + '/images/generations'), None
    return None, f'OpenAI does not support operation {operation!r}.'


def _custom_chat_credential() -> tuple[str | None, str | None]:
    base = os.getenv('PROMPT_BASE_URL', '').strip()
    if not base:
        return None, 'Set PROMPT_BASE_URL to configure a custom Chat Completions endpoint.'
    # A custom destination must never inherit OPENAI_API_KEY.
    key = os.getenv('PROMPT_API_KEY', '').strip()
    if not key:
        return None, 'Custom prompt endpoint requires PROMPT_API_KEY.'
    return key, None


def _custom_chat_endpoint(operation: str, _options: dict[str, Any]) -> tuple[httpx.URL | None, str | None]:
    if operation not in TEXT_OPERATIONS:
        return None, 'Custom Chat Completions provider supports text prompt assistance only.'
    base = os.getenv('PROMPT_BASE_URL', '').strip()
    if not base:
        return None, 'Set PROMPT_BASE_URL to configure a custom Chat Completions endpoint.'
    try:
        url = validate_endpoint_url(base, allow_http_loopback=True, label='PROMPT_BASE_URL')
    except ProviderUnavailableError as exc:
        return None, str(exc)
    return url.copy_with(path=url.path.rstrip('/') + '/chat/completions'), None


def _comfyui_credential() -> tuple[str | None, str | None]:
    return '', None


def _comfyui_endpoint(operation: str, options: dict[str, Any]) -> tuple[httpx.URL | None, str | None]:
    if operation not in IMAGE_OPERATIONS:
        return None, 'ComfyUI supports image workflows only.'
    raw_url = options.get('comfyui_url')
    if raw_url is None:
        raw_url = os.getenv('COMFYUI_URL', 'http://127.0.0.1:8188')
    raw_url = raw_url.strip()
    if not raw_url:
        return None, 'Configure a ComfyUI server URL in Studio settings.'
    try:
        url = validate_endpoint_url(
            raw_url,
            allow_http_loopback=True,
            allow_non_loopback_http=True,
            label='ComfyUI URL',
        )
    except ProviderUnavailableError as exc:
        return None, str(exc)
    return url, None


async def _builtin_chat_adapter(target: ResolvedTarget, request: dict[str, Any]) -> str:
    from . import providers

    return await providers.chat_completions(target, request)


def _builtin_openai_image_adapter(target: ResolvedTarget, snapshot: dict[str, Any], progress, cancelled):
    from . import providers

    return providers.openai(snapshot, progress, cancelled, target=target)


def _builtin_comfy_image_adapter(target: ResolvedTarget, snapshot: dict[str, Any], progress, cancelled):
    from . import providers

    return providers.comfy(snapshot, progress, cancelled, target=target)


_PROVIDERS: dict[str, ProviderSpec] = {}


def register_provider(spec: ProviderSpec) -> ProviderSpec:
    if not spec.id or not spec.id.strip():
        raise ValueError('Provider id must be a non-empty string.')
    _PROVIDERS[spec.id] = spec
    return spec


def unregister_provider(provider_id: str) -> None:
    _PROVIDERS.pop(provider_id, None)


def is_custom_provider_id(provider_id) -> bool:
    return isinstance(provider_id, str) and CUSTOM_PROVIDER_ID.fullmatch(provider_id) is not None


def custom_provider_spec(provider_id: str) -> ProviderSpec | None:
    spec = _PROVIDERS.get(provider_id)
    return spec if spec is not None and spec.custom else None


def get_provider(provider_id: str) -> ProviderSpec:
    spec = _PROVIDERS.get(provider_id)
    if spec is None:
        if is_custom_provider_id(provider_id):
            raise ResolutionError('This custom provider was removed. Choose another provider.')
        raise ResolutionError(f'Unknown provider {provider_id!r}.')
    return spec


def registered_providers() -> list[ProviderSpec]:
    return list(_PROVIDERS.values())


def is_image_provider(provider_id: str) -> bool:
    # Stored cards stay readable after their custom provider changes or is removed.
    if is_custom_provider_id(provider_id):
        return True
    spec = _PROVIDERS.get(provider_id)
    return spec is not None and bool(spec.operations & IMAGE_OPERATIONS)


def uses_workflows(provider_id: str) -> bool:
    spec = _PROVIDERS.get(provider_id)
    return spec is not None and spec.uses_workflows


def _register_builtins() -> None:
    register_provider(
        ProviderSpec(
            id='openai',
            name='OpenAI',
            operations=frozenset({TEXT_OUTPUT, TEXT_WITH_IMAGE_INPUT, IMAGE_GENERATION, IMAGE_EDITING}),
            requires_model_id=True,
            uses_workflows=False,
            default_model_env='OPENAI_IMAGE_MODEL',
            studio_model_setting='openai_model',
            credential_resolver=_openai_credential,
            endpoint_resolver=_openai_endpoint,
            text_adapter=_builtin_chat_adapter,
            image_adapter=_builtin_openai_image_adapter,
            reserved_image_parameters=frozenset({'model', 'prompt', 'image', 'image[]'}),
        )
    )
    register_provider(
        ProviderSpec(
            id='comfyui',
            name='ComfyUI / Flux',
            operations=frozenset({IMAGE_GENERATION, IMAGE_EDITING}),
            requires_model_id=False,
            uses_workflows=True,
            credential_resolver=_comfyui_credential,
            endpoint_resolver=_comfyui_endpoint,
            image_adapter=_builtin_comfy_image_adapter,
        )
    )
    register_provider(
        ProviderSpec(
            id='custom_chat',
            name='Custom Chat Completions',
            operations=frozenset({TEXT_OUTPUT, TEXT_WITH_IMAGE_INPUT}),
            requires_model_id=True,
            uses_workflows=False,
            credential_resolver=_custom_chat_credential,
            endpoint_resolver=_custom_chat_endpoint,
            text_adapter=_builtin_chat_adapter,
        )
    )

    register_provider(
        ProviderSpec(
            id='google',
            name='Google',
            operations=ALL_OPERATIONS,
            studio_model_setting='google_model',
            image_adapter=_google_image_adapter,
            credential_resolver=_google_credential,
            endpoint_resolver=lambda _op, _opts: (GOOGLE_MODELS, None),
            text_adapter=_google_text_adapter,
        )
    )


_register_builtins()


def model_preferences(s) -> list[dict[str, Any]]:
    if s is None:  # Legacy snapshots can lack a model and have no database session.
        return []
    row = s.get(Record, 'model_preferences')
    return deepcopy(row.body['models']) if row else []


def supports_image(capabilities, operation):
    flag = 'image_editing' if operation == IMAGE_EDITING else 'text_to_image'
    # Older image catalogs omit capability flags. A text model must opt in.
    return capabilities.get(flag, not capabilities.get('text_output', False)) and (
        operation != IMAGE_EDITING or capabilities.get('max_reference_images') != 0
    )


def image_model(provider_id, model_id):
    metadata = model_metadata(provider_id, model_id)
    if (
        not metadata.get('catalogued')
        and provider_id == configured_prompt_provider_id()
        and model_id == os.getenv('PROMPT_MODEL', '').strip()
    ):
        metadata['capabilities'] = {'text_output': True}
    return metadata


def image_candidate(metadata):
    return any(supports_image(metadata.get('capabilities', {}), op) for op in IMAGE_OPERATIONS)


def managed_models(s, provider_id: str) -> list[dict[str, Any]]:
    catalog = catalog_provider(provider_id)
    preferences = [item for item in model_preferences(s) if item['provider'] == provider_id]
    by_id = {model['id']: deepcopy(model) for model in catalog.get('models', [])}
    ordered_ids = [item['model_id'] for item in preferences if item['model_id'] in by_id]
    ordered_ids += [model['id'] for model in catalog.get('models', []) if model['id'] not in ordered_ids]
    overrides = {item['model_id']: item for item in preferences}
    result = []
    for model_id in ordered_ids:
        model = by_id[model_id]
        preference = overrides.get(model_id)
        model['alias'] = preference['alias'] if preference else ''
        if preference:
            model['active'] = preference['active']
        if image_candidate(model):
            result.append(model)
    return result


def is_hidden_model(s, provider_id: str, model_id: str | None) -> bool:
    if not model_id:
        return False
    if not image_candidate(image_model(provider_id, model_id)):
        return True
    return any(model['id'] == model_id and not model['active'] for model in managed_models(s, provider_id))


def effective_default_model_with_source(s, provider_id: str) -> tuple[str, str]:
    spec = get_provider(provider_id)
    env_model = os.getenv(spec.default_model_env, '').strip() if spec.default_model_env else ''
    if env_model and not is_hidden_model(s, provider_id, env_model):
        return env_model, 'env_default'
    models = managed_models(s, provider_id)
    configured = catalog_provider(provider_id).get('default_model')
    if configured and not is_hidden_model(s, provider_id, configured):
        return configured, 'catalog_default'
    active = next((model['id'] for model in models if model['active']), None)
    if active:
        return active, 'active_fallback'
    if (spec.catalog_fallback_default and not catalog_provider(provider_id)['models']
            and not is_hidden_model(s, provider_id, spec.catalog_fallback_default)):
        return spec.catalog_fallback_default, 'catalog_default'
    if spec.custom:
        raise ResolutionError(
            f'{spec.name} has no image model. Choose another provider or add one in advanced provider settings.'
        )
    if provider_id == 'openai':
        raise ResolutionError('At least one OpenAI model must be active.')
    raise ResolutionError(f'At least one {spec.name} model must be active.')


def effective_default_model(s, provider_id: str) -> str:
    model_id, _ = effective_default_model_with_source(s, provider_id)
    return model_id


def resolve_image_model(
    s,
    provider_id: str,
    model_override: str | None = None,
    *,
    studio_settings: dict[str, Any] | None = None,
) -> tuple[str | None, str]:
    spec = get_provider(provider_id)
    if not spec.requires_model_id:
        return None, 'workflow'
    if model_override and model_override.strip():
        return model_override.strip(), 'card_override'
    if spec.studio_model_setting and studio_settings is not None:
        studio_model = studio_settings.get(spec.studio_model_setting)
        if studio_model and not is_hidden_model(s, provider_id, studio_model):
            return studio_model, 'studio_default'
        if studio_model and provider_id == 'google':
            raise UnsupportedOperationError('The selected Nano Banana model is unavailable. Update Studio settings.')
    return effective_default_model_with_source(s, provider_id)


def _normalize_text_capabilities(metadata: dict[str, Any], allow_images_env: bool) -> dict[str, Any]:
    raw = deepcopy(metadata.get('capabilities', {}))
    catalogued = metadata.get('catalogued', False)
    if 'text_output' in raw:
        text_output = bool(raw['text_output'])
    elif catalogued and (raw.get('text_to_image') or raw.get('image_editing')):
        text_output = False
    else:
        text_output = True

    if raw.get('image_input') is False:
        image_input = False
    else:
        image_input = bool(allow_images_env)

    raw['text_output'] = text_output
    raw['image_input'] = image_input
    return raw


def configured_prompt_provider_id() -> str:
    explicit = os.getenv('PROMPT_PROVIDER', '').strip()
    if explicit:
        return explicit
    if os.getenv('PROMPT_BASE_URL', '').strip():
        return 'custom_chat'
    return 'openai'


def resolve_prompt_target(
    operation: Operation = TEXT_OUTPUT,
    *,
    provider_id: str | None = None,
    model_id: str | None = None,
    require_credentials: bool = True,
) -> ResolvedTarget:
    if operation not in TEXT_OPERATIONS:
        raise UnsupportedOperationError(f'Unsupported prompt operation {operation!r}.')

    selected_model = (model_id if model_id is not None else os.getenv('PROMPT_MODEL', '')).strip()
    if not selected_model:
        raise ProviderUnavailableError('Prompt assistance is not configured. Set PROMPT_MODEL to enable it.')

    selected_provider = (provider_id or configured_prompt_provider_id()).strip()
    no_effort = selected_provider == 'google' or is_custom_provider_id(selected_provider)
    effort = '' if no_effort else os.getenv('PROMPT_REASONING_EFFORT', '').strip()
    if effort not in VALID_REASONING_EFFORTS:
        raise ProviderUnavailableError('PROMPT_REASONING_EFFORT must be blank, none, or low.')

    spec = get_provider(selected_provider)
    if spec.unavailable_reason:
        raise ProviderUnavailableError(spec.unavailable_reason)
    if operation not in spec.operations:
        raise UnsupportedOperationError(
            f'{spec.name} does not support {operation.replace("_", " ")}.' if spec.custom
            else f'Provider {selected_provider!r} does not support {operation.replace("_", " ")}.'
        )
    if spec.text_adapter is None:
        raise UnsupportedOperationError(f'Provider {selected_provider!r} has no text adapter.')

    endpoint, endpoint_reason = spec.endpoint_resolver(operation, {})
    if endpoint is None and endpoint_reason:
        raise ProviderUnavailableError(endpoint_reason)

    credential, credential_reason = spec.credential_resolver()
    if require_credentials and not credential:
        raise ProviderUnavailableError(credential_reason or f'Provider {selected_provider!r} is not configured.')

    metadata = model_metadata(selected_provider, selected_model)
    if selected_provider == 'google' and not metadata['catalogued']:
        raise UnsupportedOperationError('Choose a catalogued Gemini writing model.')
    if spec.custom and not metadata['catalogued']:
        raise UnsupportedOperationError(f'Model {selected_model!r} is not configured for {spec.name}.')
    # Custom providers declare image input explicitly.
    allow_images = spec.custom or os.getenv('PROMPT_ALLOW_IMAGES', '').lower() in ('true', '1')
    capabilities = _normalize_text_capabilities(metadata, allow_images)

    if not capabilities.get('text_output', False):
        raise UnsupportedOperationError(f'Model {selected_model!r} does not support text output.')
    if operation == TEXT_WITH_IMAGE_INPUT and not capabilities.get('image_input', False):
        raise UnsupportedOperationError('Image inspiration is disabled for this model.')

    source = 'explicit' if model_id is not None else 'env_prompt_model'
    return ResolvedTarget(
        provider_id=selected_provider,
        operation=operation,
        model_id=selected_model,
        workflow=None,
        capabilities=capabilities,
        parameters=deepcopy(metadata.get('parameters', {})),
        model_metadata=metadata,
        source=source,
        endpoint=endpoint,
        credential=credential if require_credentials else None,
        options={'reasoning_effort': effort, 'allow_images': capabilities['image_input']},
    )


def approved_prompt_models(s, provider_id):
    """Preserve server opt-in. Extra choices must explicitly declare text output."""
    if is_custom_provider_id(provider_id):
        # Saving a text model in advanced settings is the opt-in.
        spec = custom_provider_spec(provider_id)
        model = spec and not spec.unavailable_reason and spec.operation_models.get(TEXT_OUTPUT)
        return {model: model_metadata(provider_id, model)} if model else {}
    default = os.getenv('PROMPT_MODEL', '').strip()
    if not default:
        return {}
    models = {}
    if provider_id == configured_prompt_provider_id():
        models[default] = model_metadata(provider_id, default)
    managed = {m['id']: m for m in managed_models(s, provider_id)}
    for entry in catalog_provider(provider_id)['models']:
        model = managed.get(entry['id'], entry)
        if not model.get('active', True):
            models.pop(model['id'], None)
        elif model.get('capabilities', {}).get('text_output'):
            models[model['id']] = model
    return models


def resolve_writing_choice(s, operation, choice):
    if not choice:
        target = resolve_prompt_target(operation)
        if target.model_id not in approved_prompt_models(s, target.provider_id):
            raise UnsupportedOperationError('The default writing model is hidden. Choose another writing model.')
        return target
    provider, model = choice['provider'], choice['model']
    if model not in approved_prompt_models(s, provider):
        raise UnsupportedOperationError('Writing model unavailable. Choose a configured writing model.')
    return resolve_prompt_target(operation, provider_id=provider, model_id=model)


def prompt_choices(s, spec):
    if TEXT_OUTPUT not in spec.operations:
        return []
    choices = []
    for model_id, metadata in approved_prompt_models(s, spec.id).items():
        reason = None
        images = False
        try:
            target = resolve_prompt_target(TEXT_OUTPUT, provider_id=spec.id, model_id=model_id)
            images = TEXT_WITH_IMAGE_INPUT in spec.operations and target.capabilities['image_input']
        except ResolutionError as exc:
            reason = str(exc)
        choices.append({
            'id': model_id,
            'label': metadata.get('alias') or metadata.get('label') or model_id,
            'image_input': images,
            'availability_reason': reason,
        })
    return choices


def workflow_capabilities(workflow):
    from .reference_limits import WORKFLOW_REFERENCE_ROLES

    mappings = workflow['mappings']
    roles = sorted(set(mappings).intersection(WORKFLOW_REFERENCE_ROLES))
    # map_workflow requires every mapped image, even for a prompt-only request.
    return {
        'text_output': False,
        'image_input': False,
        'text_to_image': 'prompt' in mappings and not roles,
        'image_editing': bool(roles),
        'reference_roles': roles,
        'output_nodes': workflow.get('outputs', []),
    }


def resolve_snapshot_target(
    snapshot: dict[str, Any],
    *,
    require_credentials: bool = False,
) -> ResolvedTarget:
    from .domain import map_workflow
    from .reference_limits import validate_reference_roles, validate_model_references

    provider_id = snapshot.get('provider') or snapshot['card']['provider']
    spec = get_provider(provider_id)
    if spec.unavailable_reason:
        raise ProviderUnavailableError(spec.unavailable_reason)
    references = snapshot.get('references') or []
    operation: Operation = IMAGE_EDITING if references else IMAGE_GENERATION
    if operation not in spec.operations:
        if spec.custom:
            fix = 'Add one in advanced provider settings' + (' or remove the references.' if references else '.')
            raise UnsupportedOperationError(
                f'{spec.name} has no {operation.replace("_", " ")} model. {fix}'
            )
        raise UnsupportedOperationError(
            f'Provider {provider_id!r} does not support {operation.replace("_", " ")}.'
        )
    if spec.image_adapter is None:
        raise UnsupportedOperationError(f'Provider {provider_id!r} has no image adapter.')
    if spec.custom:
        saved = snapshot.get('provider_info')
        if saved and saved.get('destination') != spec.provenance['destination']:
            raise ProviderUnavailableError(
                f'The connection settings of {spec.name} changed since this run was prepared. '
                'Start a new run.'
            )

    validate_reference_roles(spec, references)
    params = snapshot['card'].get('parameters', {})
    if spec.uses_workflows:
        wf = snapshot.get('workflow')
        if not wf:
            raise ResolutionError('Choose an imported ComfyUI workflow.')
        mappings = wf.get('mappings', {})
        allowed = {k[6:] for k in mappings if k.startswith('param:')}
        extra = set(params) - allowed
        if extra:
            raise UnsupportedOperationError(
                'Parameters must be mapped in this workflow: ' + ', '.join(sorted(extra))
            )
        for ref in references:
            if ref['role'] not in mappings:
                raise UnsupportedOperationError(f"Workflow has no mapping for {ref['role']}.")
        map_workflow(wf, snapshot['prompt'], {r['role']: r['path'] for r in references}, params)
        capabilities = workflow_capabilities(wf)
        workflow_params = {
            key[6:]: {'target': target} for key, target in mappings.items() if key.startswith('param:')
        }
        comfyui_url = snapshot.get('comfyui_url')
        endpoint, endpoint_reason = spec.endpoint_resolver(operation, {'comfyui_url': comfyui_url})
        if endpoint is None:
            raise ProviderUnavailableError(endpoint_reason or 'ComfyUI server URL is not configured.')
        return ResolvedTarget(
            provider_id=provider_id,
            operation=operation,
            model_id=None,
            workflow=wf,
            capabilities=capabilities,
            parameters=workflow_params,
            model_metadata=None,
            source='workflow',
            endpoint=endpoint,
            credential=None,
            options={'comfyui_url': comfyui_url},
        )

    if provider_id == 'google' and not snapshot.get('model'):
        raise UnsupportedOperationError('This Google run has no saved model. Choose a model and start a new run.')
    model_id = snapshot.get('model') or (
        spec.operation_models[operation] if spec.custom else effective_default_model(None, provider_id)
    )
    metadata = snapshot.get('model_metadata') or image_model(provider_id, model_id)
    if spec.custom and not metadata.get('catalogued'):
        raise UnsupportedOperationError(
            f'Model {model_id!r} is not configured for {spec.name}. Choose a configured model.'
        )
    if provider_id == 'google':
        if not metadata.get('catalogued') or metadata.get('id') != model_id:
            raise UnsupportedOperationError('Choose a catalogued Nano Banana model.')
        if set(params) - {'aspect_ratio', 'image_size'}:
            raise UnsupportedOperationError('Nano Banana accepts only aspect_ratio and image_size parameters.')
    capabilities = deepcopy(metadata.get('capabilities', {}))
    validate_model_references(model_id, capabilities, len(references))
    if not references and not supports_image(capabilities, IMAGE_GENERATION):
        raise UnsupportedOperationError(f'Model {model_id!r} does not support text-to-image generation.')
    if spec.custom and references and not supports_image(capabilities, IMAGE_EDITING):
        raise UnsupportedOperationError(f'Model {model_id!r} does not support image editing.')
    # Stored snapshots can carry older parameter definitions even after a catalog change.
    reserved = spec.reserved_image_parameters.intersection(params)
    if reserved:
        raise UnsupportedOperationError(
            f'Remove reserved {spec.name} image parameters: ' + ', '.join(sorted(reserved))
        )
    validate_parameters(provider_id, model_id, params, metadata.get('parameters', {}))

    endpoint, endpoint_reason = spec.endpoint_resolver(operation, {})
    if (require_credentials or spec.custom) and endpoint is None and endpoint_reason:
        raise ProviderUnavailableError(endpoint_reason)

    credential: str | None = None
    if require_credentials:
        credential, credential_reason = spec.credential_resolver()
        if not credential:
            raise ProviderUnavailableError(
                credential_reason or f'Provider {provider_id!r} is not configured.'
            )

    return ResolvedTarget(
        provider_id=provider_id,
        operation=operation,
        model_id=model_id,
        workflow=None,
        capabilities=capabilities,
        parameters=deepcopy(metadata.get('parameters', {})),
        model_metadata=metadata,
        source='snapshot' if snapshot.get('model') else 'default',
        endpoint=endpoint,
        credential=credential,
    )


def resolve_target(
    operation: Operation,
    *,
    snapshot: dict[str, Any] | None = None,
    provider_id: str | None = None,
    model_id: str | None = None,
    require_credentials: bool = False,
) -> ResolvedTarget:
    """Common entry point for resolving a provider and model/workflow for an operation."""
    if operation in TEXT_OPERATIONS:
        return resolve_prompt_target(
            operation,
            provider_id=provider_id,
            model_id=model_id,
            require_credentials=require_credentials,
        )
    if operation in IMAGE_OPERATIONS:
        if snapshot is None:
            raise ResolutionError('Image operation resolution requires a run snapshot.')
        resolved = resolve_snapshot_target(snapshot, require_credentials=require_credentials)
        if resolved.operation != operation:
            raise UnsupportedOperationError(
                f'Snapshot resolves to {resolved.operation!r}, not {operation!r}.'
            )
        return resolved
    raise UnsupportedOperationError(f'Unknown operation {operation!r}.')


def _model_availability_reason(model: dict[str, Any]) -> str | None:
    if not model.get('active', True):
        if model.get('status') == 'deprecated':
            return 'Deprecated model; reactivate in Manage models to select it as a default.'
        return 'Disabled in Manage models.'
    if model.get('status') == 'retiring':
        return 'Retiring model; consider switching to a current model.'
    return None


def _operation_status(
    spec: ProviderSpec,
    operation: Operation,
    *,
    configured: bool,
    config_reason: str | None,
    prompt_model: str,
    writing=(),
    models=(),
) -> dict[str, Any]:
    if operation not in spec.operations:
        return {'available': False, 'reason': f'{spec.name} does not support {operation.replace("_", " ")}.'}
    if spec.unavailable_reason:
        return {'available': False, 'reason': spec.unavailable_reason}

    if operation in TEXT_OPERATIONS:
        if not prompt_model and not spec.custom:
            return {'available': False, 'reason': 'Set PROMPT_MODEL to enable prompt assistance.'}
        if not writing:
            return {'available': False, 'reason': 'No active writing model for this provider.'}
        available = [choice for choice in writing if not choice['availability_reason']]
        if not available:
            return {'available': False, 'reason': writing[0]['availability_reason']}
        if operation == TEXT_WITH_IMAGE_INPUT and not any(choice['image_input'] for choice in available):
            return {'available': False, 'reason': 'Image inspiration is disabled for these models.'}
        return {'available': True, 'reason': None}

    if spec.uses_workflows:
        if not configured:
            return {'available': False, 'reason': config_reason}
        if not models:
            return {'available': False, 'reason': 'Import a ComfyUI workflow to run this provider.'}
        if not any(supports_image(m['capabilities'], operation) for m in models):
            reason = (
                'No imported ComfyUI workflow maps a reference image input.'
                if operation == IMAGE_EDITING else 'All imported ComfyUI workflows require reference images.'
            )
            return {'available': False, 'reason': reason}
        return {'available': True, 'reason': None}

    if not configured:
        return {'available': False, 'reason': config_reason}
    if spec.image_adapter is None:
        return {'available': False, 'reason': f'{spec.name} has no image adapter.'}
    endpoint, reason = spec.endpoint_resolver(operation, {})
    if endpoint is None and reason:
        return {'available': False, 'reason': reason}
    if not any(m.get('active', True) and supports_image(m.get('capabilities', {}), operation) for m in models):
        return {'available': False, 'reason': f'No active model supports {operation.replace("_", " ")}.'}
    return {'available': True, 'reason': None}


def provider_inventory(s, *, studio_settings: dict[str, Any]) -> list[dict[str, Any]]:
    """Build a safe, secret-free inventory of registered providers, models, and capabilities."""
    prompt_model = os.getenv('PROMPT_MODEL', '').strip()
    prompt_provider_id = configured_prompt_provider_id()
    inventory: list[dict[str, Any]] = []

    for spec in registered_providers():
        catalog = catalog_provider(spec.id)
        credential, credential_reason = spec.credential_resolver()
        if spec.uses_workflows:
            endpoint, endpoint_reason = spec.endpoint_resolver(
                IMAGE_GENERATION, {'comfyui_url': studio_settings.get('comfyui_url')}
            )
            configured = endpoint is not None
            config_reason = endpoint_reason
        elif spec.operations & IMAGE_OPERATIONS:
            configured = bool(credential)
            config_reason = credential_reason
        else:
            endpoint, endpoint_reason = spec.endpoint_resolver(TEXT_OUTPUT, {})
            configured = bool(credential) and endpoint is not None
            config_reason = endpoint_reason or credential_reason

        if spec.uses_workflows:
            workflows = records(s, 'workflow')
            workflow_models = []
            for workflow in workflows:
                mappings = workflow.body['mappings']
                workflow_models.append({
                    'id': workflow.id,
                    'label': workflow.body['name'],
                    'catalogued': True,
                    'capabilities': workflow_capabilities(workflow.body),
                    'parameters': {
                        key[6:]: {'target': target}
                        for key, target in mappings.items()
                        if key.startswith('param:')
                    },
                })
            operations = {
                op: _operation_status(
                    spec,
                    op,
                    configured=configured,
                    config_reason=config_reason,
                    prompt_model=prompt_model,
                    models=workflow_models,
                )
                for op in (TEXT_OUTPUT, TEXT_WITH_IMAGE_INPUT, IMAGE_GENERATION, IMAGE_EDITING)
            }
            available = any(item['available'] for item in operations.values())
            inventory.append({
                'id': spec.id,
                'name': catalog.get('name', spec.name),
                'configured': configured,
                'available': available,
                'availability_reason': None if available else (config_reason or operations[IMAGE_GENERATION]['reason']),
                'operations': operations,
                'model': 'Imported workflow',
                'workflows': workflow_models,
            })
            continue

        models: list[dict[str, Any]] = []
        default_model: str | None = None
        selected_model: str | None = None

        if spec.operations & IMAGE_OPERATIONS:
            try:
                default_model = effective_default_model(s, spec.id)
            except ResolutionError:
                default_model = None
            studio_choice = (
                studio_settings.get(spec.studio_model_setting)
                if spec.studio_model_setting
                else None
            )
            selected_model = studio_choice or default_model
            for entry in managed_models(s, spec.id):
                model_entry = entry | {
                    'catalogued': True,
                    'availability_reason': _model_availability_reason(entry),
                }
                models.append(model_entry)
            for model_id in {selected_model, default_model}:
                if model_id and not any(entry['id'] == model_id for entry in models):
                    models.append({
                        'id': model_id,
                        'label': model_id,
                        'catalogued': False,
                        'capabilities': {},
                        'parameters': deepcopy(parameter_definitions(spec.id, model_id)),
                        'availability_reason': None,
                    })

        writing = prompt_choices(s, spec)
        operations = {
            op: _operation_status(
                spec,
                op,
                configured=configured,
                config_reason=config_reason,
                writing=writing,
                prompt_model=prompt_model,
                models=models,
            )
            for op in (TEXT_OUTPUT, TEXT_WITH_IMAGE_INPUT, IMAGE_GENERATION, IMAGE_EDITING)
        }
        available = any(item['available'] for item in operations.values())
        entry: dict[str, Any] = {
            'id': spec.id,
            'name': catalog.get('name', spec.name),
            'configured': configured,
            'available': available,
            'availability_reason': None if configured else config_reason,
            'operations': operations,
            'models': models,
            'prompt_models': writing,
        }
        if spec.operations & IMAGE_OPERATIONS:
            entry['model'] = selected_model
            entry['default_model'] = default_model
            entry['custom_model_parameters'] = deepcopy(catalog.get('custom_model_parameters', {}))
            if catalog.get('source_url'):
                entry['source_url'] = catalog.get('source_url')
        if spec.custom:
            entry.update(
                custom=True,
                endpoint_label=spec.provenance['endpoint'],
                operation_models=dict(spec.operation_models),
            )
        if prompt_model and prompt_provider_id == spec.id:
            entry['prompt_model'] = prompt_model
            meta = model_metadata(spec.id, prompt_model)
            entry['prompt_capabilities'] = _normalize_text_capabilities(
                meta, os.getenv('PROMPT_ALLOW_IMAGES', '').lower() in ('true', '1')
            )
            entry['prompt_capabilities']['image_input'] = any(
                choice['id'] == prompt_model and choice['image_input'] for choice in writing
            )
            if not spec.operations & IMAGE_OPERATIONS:
                models.append({
                    'id': prompt_model,
                    'label': meta.get('label', prompt_model),
                    'catalogued': meta.get('catalogued', False),
                    'capabilities': entry['prompt_capabilities'],
                    'parameters': deepcopy(meta.get('parameters', {})),
                    'availability_reason': None,
                })
        inventory.append(entry)

    return inventory
