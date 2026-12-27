"""Studio settings, model preferences, and provider catalog operations."""
from ..db import Record
from ..model_catalog import get_catalog
from ..model_resolution import is_hidden_model, model_preferences, provider_inventory
from ..service import settings

def read_settings(session_factory):
    with session_factory() as s: return settings(s)


def save_settings(session_factory, body):
    from urllib.parse import urlparse
    u = urlparse(body.comfyui_url)
    if u.scheme not in ['http', 'https'] or not u.hostname or u.username or u.password: raise ValueError('Enter a valid ComfyUI HTTP URL without credentials.')
    with session_factory.begin() as s:
        if body.openai_model and is_hidden_model(s, 'openai', body.openai_model):
            raise ValueError('Activate this model in Manage models before selecting it as the studio default.')
        row = s.get(Record, 'settings')
        if row: row.body = body.model_dump()
        else: s.add(Record(id='settings', kind='settings', body=body.model_dump()))
    with session_factory() as s:
        return settings(s)


def provider_info(session_factory):
    with session_factory() as s:
        return provider_inventory(s, studio_settings=settings(s))


def save_model_preferences(session_factory, body):
    catalog = get_catalog()['providers']
    entries = [item.model_dump() for item in body.models]
    keys = [(item['provider'], item['model_id']) for item in entries]
    if len(set(keys)) != len(keys):
        raise ValueError('Model preferences must not contain duplicate models.')
    catalog_keys = {
        (provider_id, model['id'])
        for provider_id, provider in catalog.items()
        for model in provider.get('models', [])
    }
    if any(key not in catalog_keys for key in keys):
        raise ValueError('Model preferences contain an unknown catalog model.')
    if set(keys) != catalog_keys:
        raise ValueError('Model preferences must include every catalog model. Reload and try again.')
    if not any(item['provider'] == 'openai' and item['active'] for item in entries):
        raise ValueError('At least one OpenAI model must be active.')
    with session_factory.begin() as s:
        previous = model_preferences(s)
        retained = [item for item in previous if (item['provider'], item['model_id']) not in catalog_keys]
        row = s.get(Record, 'model_preferences')
        data = {'models': entries + retained}
        if row:
            row.body = data
        else:
            s.add(Record(id='model_preferences', kind='model_preferences', body=data))
    return {'saved': True}


