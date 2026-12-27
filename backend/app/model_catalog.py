import json
import os
import re
from functools import lru_cache
from pathlib import Path

DEFAULT_CATALOG_PATH = Path(__file__).with_name('model_catalog.json')


@lru_cache(maxsize=1)
def get_catalog():
    configured_path = os.getenv('MODEL_CATALOG_PATH')
    path = Path(configured_path).expanduser() if configured_path else DEFAULT_CATALOG_PATH
    if not path.is_absolute():
        path = Path(__file__).resolve().parents[2] / path
    try:
        catalog = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, json.JSONDecodeError) as exc:
        raise RuntimeError(f'Could not load model catalog at {path}: {exc}') from exc
    if not isinstance(catalog, dict) or catalog.get('version') != 1 or not isinstance(catalog.get('providers'), dict):
        raise RuntimeError(f'Model catalog at {path} must have version 1 and a providers object.')
    providers = catalog['providers']
    if 'openai' not in providers or 'comfyui' not in providers:
        raise RuntimeError(f'Model catalog at {path} must define openai and comfyui providers.')
    for provider_id, provider in providers.items():
        if not isinstance(provider, dict) or not isinstance(provider.get('models'), list):
            raise RuntimeError(f'Model catalog provider {provider_id!r} must define a models list.')
        model_ids = set()
        for model in provider['models']:
            if not isinstance(model, dict) or not isinstance(model.get('id'), str) or not model['id'].strip():
                raise RuntimeError(f'Model catalog provider {provider_id!r} contains a model without an id.')
            if model['id'] in model_ids:
                raise RuntimeError(f'Model catalog provider {provider_id!r} has duplicate model id {model["id"]!r}.')
            model_ids.add(model['id'])
            if model.get('status') not in ('current', 'retiring', 'deprecated'):
                raise RuntimeError(f'Model {model["id"]!r} must have status current, retiring, or deprecated.')
            if type(model.get('active')) is not bool:
                raise RuntimeError(f'Model {model["id"]!r} must have an active boolean.')
            capabilities = model.get('capabilities', {})
            if not isinstance(capabilities, dict) or not isinstance(model.get('parameters', {}), dict):
                raise RuntimeError(f'Model {model["id"]!r} must define capabilities and parameters objects.')
            for flag in ('text_output', 'image_input', 'text_to_image', 'image_editing'):
                if flag in capabilities and type(capabilities[flag]) is not bool:
                    raise RuntimeError(f'Model {model["id"]!r} capability {flag!r} must be a boolean.')
            max_references = capabilities.get('max_reference_images')
            if max_references is not None and (type(max_references) is not int or max_references < 0):
                raise RuntimeError(f'Model {model["id"]!r} max_reference_images must be a non-negative integer.')
            if 'output_formats' in capabilities and (
                not isinstance(capabilities['output_formats'], list)
                or any(not isinstance(value, str) for value in capabilities['output_formats'])
            ):
                raise RuntimeError(f'Model {model["id"]!r} output_formats must be a list of strings.')
            _validate_parameter_definitions(provider_id, model['id'], model.get('parameters', {}), path)
        _validate_parameter_definitions(provider_id, 'custom model', provider.get('custom_model_parameters', {}), path)
        default_model = provider.get('default_model')
        if default_model is not None and (
            not isinstance(default_model, str)
            or default_model not in model_ids
            or not next(model['active'] for model in provider['models'] if model['id'] == default_model)
        ):
            raise RuntimeError(f'Model catalog provider {provider_id!r} default_model must name an active model.')
    return catalog


def catalog_provider(provider_id):
    return get_catalog()['providers'].get(provider_id) or {
        'models': [],
        'custom_model_parameters': {},
    }


def catalog_model(provider_id, model_id):
    return next(
        (model for model in catalog_provider(provider_id).get('models', []) if model['id'] == model_id),
        None,
    )


def is_hidden_model(provider_id, model_id):
    model = catalog_model(provider_id, model_id)
    return model is not None and not model['active']


def default_model_for_provider(provider_id, env_var=None):
    provider = catalog_provider(provider_id)
    env_model = os.getenv(env_var, '').strip() if env_var else ''
    if env_model and not is_hidden_model(provider_id, env_model):
        return env_model
    configured = provider.get('default_model')
    if configured and not is_hidden_model(provider_id, configured):
        return configured
    return next((model['id'] for model in provider.get('models', []) if model.get('active')), None)


def default_openai_model():
    return default_model_for_provider('openai', 'OPENAI_IMAGE_MODEL') or 'gpt-image-2.6-sunburst'


def _validate_parameter_definitions(provider_id, model_id, definitions, path):
    if not isinstance(definitions, dict):
        raise RuntimeError(f'Model catalog {path} has invalid parameters for {provider_id}/{model_id}.')
    for name, definition in definitions.items():
        if not isinstance(name, str) or not isinstance(definition, dict):
            raise RuntimeError(f'Model catalog {path} has an invalid parameter for {provider_id}/{model_id}.')
        kind = definition.get('type')
        if kind not in ('integer', 'number', 'string', 'boolean', 'enum'):
            raise RuntimeError(f'Model catalog {path} has an unsupported type for {provider_id}/{model_id}/{name}.')
        if kind == 'enum' and (not isinstance(definition.get('values'), list) or not definition['values']):
            raise RuntimeError(f'Model catalog {path} needs non-empty values for {provider_id}/{model_id}/{name}.')
        if 'pattern' in definition:
            if not isinstance(definition['pattern'], str):
                raise RuntimeError(f'Model catalog {path} has an invalid pattern for {provider_id}/{model_id}/{name}.')
            try:
                re.compile(definition['pattern'])
            except re.error as exc:
                raise RuntimeError(f'Model catalog {path} has an invalid pattern for {provider_id}/{model_id}/{name}: {exc}') from exc
        if 'format' in definition and definition['format'] != 'image_size':
            raise RuntimeError(f'Model catalog {path} has an unsupported format for {provider_id}/{model_id}/{name}.')
        requires = definition.get('requires')
        if requires is not None and (
            not isinstance(requires, dict)
            or not isinstance(requires.get('parameter'), str)
            or not isinstance(requires.get('values'), list)
            or not requires['values']
        ):
            raise RuntimeError(f'Model catalog {path} has invalid requirements for {provider_id}/{model_id}/{name}.')
        if requires and requires['parameter'] not in definitions:
            raise RuntimeError(f'Model catalog {path} requirement for {provider_id}/{model_id}/{name} references an unknown parameter.')
        if kind in ('integer', 'number'):
            for bound in ('minimum', 'maximum'):
                if bound in definition and (type(definition[bound]) not in (int, float) or (kind == 'integer' and type(definition[bound]) is not int)):
                    raise RuntimeError(f'Model catalog {path} has an invalid {bound} for {provider_id}/{model_id}/{name}.')
            if definition.get('minimum', float('-inf')) > definition.get('maximum', float('inf')):
                raise RuntimeError(f'Model catalog {path} has inverted bounds for {provider_id}/{model_id}/{name}.')
        if 'default' in definition and not _matches_definition(kind, definition['default'], definition):
            raise RuntimeError(f'Model catalog {path} has an invalid default for {provider_id}/{model_id}/{name}.')


def _matches_definition(kind, value, definition):
    if kind == 'integer':
        return type(value) is int and value >= definition.get('minimum', float('-inf')) and value <= definition.get('maximum', float('inf'))
    if kind == 'number':
        return type(value) in (int, float) and value >= definition.get('minimum', float('-inf')) and value <= definition.get('maximum', float('inf'))
    if kind == 'string':
        if not isinstance(value, str):
            return False
        if 'pattern' in definition and re.fullmatch(definition['pattern'], value) is None:
            return False
        if definition.get('format') == 'image_size' and value != 'auto':
            width, height = (int(dimension) for dimension in value.split('x'))
            return (
                width > 0
                and height > 0
                and width % 16 == 0
                and height % 16 == 0
                and 1 / 3 <= width / height <= 3
            )
        return True
    if kind == 'boolean':
        return type(value) is bool
    return value in definition.get('values', [])


def model_details(provider_id, model_id):
    return catalog_model(provider_id, model_id)


def model_metadata(provider_id, model_id):
    model = model_details(provider_id, model_id)
    if model is not None:
        return {**model, 'catalogued': True}
    return {
        'id': model_id,
        'label': model_id,
        'catalogued': False,
        'capabilities': {},
        'parameters': parameter_definitions(provider_id, model_id),
    }


def parameter_definitions(provider_id, model_id):
    provider = catalog_provider(provider_id)
    model = model_details(provider_id, model_id)
    if model is not None:
        return model.get('parameters', {})
    return provider.get('custom_model_parameters', {})


def validate_parameters(provider_id, model_id, parameters, definitions=None):
    definitions = definitions if definitions is not None else parameter_definitions(provider_id, model_id)
    unsupported = set(parameters) - set(definitions)
    if unsupported:
        raise ValueError(f'Unsupported {provider_id} parameter(s): ' + ', '.join(sorted(unsupported)))
    for name, value in parameters.items():
        definition = definitions[name]
        kind = definition.get('type')
        if not _matches_definition(kind, value, definition):
            raise ValueError(f'Invalid value for {provider_id} parameter {name!r}.')
        if kind in ('integer', 'number'):
            if 'minimum' in definition and value < definition['minimum']:
                raise ValueError(f'{provider_id} parameter {name!r} must be at least {definition["minimum"]}.')
            if 'maximum' in definition and value > definition['maximum']:
                raise ValueError(f'{provider_id} parameter {name!r} must be at most {definition["maximum"]}.')
        requires = definition.get('requires')
        if requires and parameters.get(requires['parameter']) not in requires['values']:
            choices = ', '.join(requires['values'])
            raise ValueError(f'{provider_id} parameter {name!r} requires {requires["parameter"]} to be one of: {choices}.')
