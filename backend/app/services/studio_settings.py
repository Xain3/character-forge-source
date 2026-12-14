"""Studio settings, model preferences, and provider catalog operations."""
import os
from copy import deepcopy

from ..db import Record, records
from ..model_catalog import get_catalog, parameter_definitions
from ..reference_limits import WORKFLOW_REFERENCE_ROLES
from ..service import settings, managed_models, effective_openai_default, is_hidden_model, model_preferences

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
    catalog = get_catalog()
    openai_catalog = catalog['providers']['openai']
    comfyui_catalog = catalog['providers']['comfyui']
    with session_factory() as s:
        default_model = effective_openai_default(s)
        model = settings(s)['openai_model'] or default_model
        openai_models = [entry | {'catalogued': True} for entry in managed_models(s, 'openai')]
        workflows = records(s, 'workflow')
        workflow_models = []
        for workflow in workflows:
            mappings = workflow.body['mappings']
            reference_roles = sorted(role for role in mappings if role in WORKFLOW_REFERENCE_ROLES)
            workflow_models.append({
                'id': workflow.id,
                'label': workflow.body['name'],
                'catalogued': True,
                'capabilities': {
                    'text_to_image': 'prompt' in mappings,
                    'image_editing': bool(reference_roles),
                    'reference_roles': reference_roles,
                    'output_nodes': workflow.body['outputs'],
                },
                'parameters': {key[6:]: {'target': target} for key, target in mappings.items() if key.startswith('param:')},
            })
    for model_id in {model, default_model}:
        if model_id and not any(entry['id'] == model_id for entry in openai_models):
            openai_models.append({
                'id': model_id,
                'label': model_id,
                'catalogued': False,
                'capabilities': {},
                'parameters': deepcopy(parameter_definitions('openai', model_id)),
            })
    return [
        {
            'id': 'openai',
            'name': openai_catalog.get('name', 'OpenAI Images'),
            'configured': bool(os.getenv('OPENAI_API_KEY')),
            'model': model,
            'default_model': default_model,
            'models': openai_models,
            'custom_model_parameters': deepcopy(openai_catalog.get('custom_model_parameters', {})),
            'source_url': openai_catalog.get('source_url'),
        },
        {
            'id': 'comfyui',
            'name': comfyui_catalog.get('name', 'ComfyUI / Flux'),
            'configured': True,
            'model': 'Imported workflow',
            'workflows': workflow_models,
        },
    ]


def save_model_preferences(session_factory, body):
    catalog = get_catalog()['providers']
    entries = [item.model_dump() for item in body.models]
    keys = [(item['provider'], item['model_id']) for item in entries]
    if len(set(keys)) != len(keys):
        raise ValueError('Model preferences must not contain duplicate models.')
    catalog_keys = {('openai', model['id']) for model in catalog['openai']['models']}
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


