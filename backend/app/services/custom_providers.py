"""Create, edit, remove and check user-configured providers."""
from uuid import uuid4
from fastapi import HTTPException

from .. import custom_providers, provider_credentials
from ..db import Record
from ..endpoint_policy import normalize_base_url

FIELDS = (
    'name', 'connection_type', 'network', 'base_url', 'auth', 'text_model', 'text_image_input',
    'generation_model', 'editing_model', 'enabled',
)


def _view(config):
    """Safe metadata only. Keys are reported as present or absent, never returned."""
    has_key = config['auth'] == 'api_key' and provider_credentials.get(
        config['id'], custom_providers.destination(config)
    ) is not None
    return {
        'id': config['id'], **{name: config[name] for name in FIELDS},
        'verification': config.get('verification', {}),
        'endpoint_label': custom_providers.endpoint_label(config['base_url']), 'has_key': has_key,
    }


def _record(s, provider_id):
    row = s.get(Record, provider_id)
    if not row or row.kind != custom_providers.KIND:
        raise HTTPException(404, 'Provider not found.')
    return row


def _data(body):
    data = body.model_dump(include=set(FIELDS))
    data['base_url'] = normalize_base_url(body.base_url, body.network)
    return data


def list_providers(session_factory):
    with session_factory() as s:
        return [_view(config) for config in custom_providers.load(s)]


def create_provider(session_factory, body):
    data = _data(body)
    if body.auth == 'api_key' and not body.api_key:
        raise ValueError('Enter an API key, or choose no authentication.')
    config = {'id': 'custom-' + uuid4().hex[:12], **data}
    with session_factory.begin() as s:
        s.add(Record(id=config['id'], kind=custom_providers.KIND, body=data))
        s.flush()
        if body.auth == 'api_key':
            provider_credentials.set_key(
                config['id'], custom_providers.destination(config), body.api_key.get_secret_value()
            )
    custom_providers.sync_registry(session_factory)
    return _view(config)


def update_provider(session_factory, provider_id, body):
    data = _data(body)
    config = {'id': provider_id, **data}
    destination = custom_providers.destination(config)
    with session_factory.begin() as s:
        row = _record(s, provider_id)
        previous = custom_providers.destination(row.body)
        if (
            body.auth == 'api_key' and not body.api_key and not body.remove_api_key
            and previous != destination and provider_credentials.get(provider_id, previous)
        ):
            raise ValueError(
                'Enter the API key again. A saved key is only sent to the base URL it was entered for.'
            )
        if all(row.body.get(field) == data[field] for field in FIELDS if field not in ('enabled', 'name')):
            data['verification'] = row.body.get('verification', {})
            config.update(data)
        row.body = data
        s.flush()
        if body.auth == 'none' or body.remove_api_key:
            provider_credentials.delete(provider_id)
        elif body.api_key:
            provider_credentials.set_key(provider_id, destination, body.api_key.get_secret_value())
    custom_providers.sync_registry(session_factory)
    return _view(config)


def delete_provider(session_factory, provider_id):
    with session_factory.begin() as s:
        s.delete(_record(s, provider_id))
        s.flush()
        provider_credentials.delete(provider_id)
    custom_providers.sync_registry(session_factory)
    return {'deleted': True}


def check_provider(session_factory, provider_id):
    with session_factory() as s:
        config = {'id': provider_id, **_record(s, provider_id).body}
    if not config['enabled']:
        raise ValueError('Enable the provider before checking the connection.')
    key = None
    if config['auth'] == 'api_key':
        key = provider_credentials.get(provider_id, custom_providers.destination(config))
        if not key:
            raise ValueError('Add an API key before checking the connection.')
    result = custom_providers.check_connection(config, key)
    with session_factory.begin() as s:
        row = _record(s, provider_id)
        if any(row.body[field] != config[field] for field in FIELDS):
            raise HTTPException(409, 'Provider settings changed. Check the connection again.')
        row.body = {**row.body, 'verification': result['verification']}
    custom_providers.sync_registry(session_factory)
    return result
