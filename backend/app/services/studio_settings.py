"""Studio settings, model preferences, and provider catalog operations."""
from ..db import Record
from ..model_catalog import get_catalog
from ..model_resolution import (
    image_candidate, image_model, validate_endpoint_url, is_hidden_model,
    model_preferences, provider_inventory, resolve_writing_choice, TEXT_OUTPUT,
    IMAGE_OPERATIONS, custom_provider_spec, is_custom_provider_id,
)
from ..service import settings

def read_settings(session_factory):
    with session_factory() as s: return settings(s)


def save_settings(session_factory, body):
    if body.comfyui_url:
        validate_endpoint_url(body.comfyui_url, allow_non_loopback_http=True, label='ComfyUI URL')
    if body.openai_model and not image_candidate(image_model('openai', body.openai_model)):
        raise ValueError('Choose an image model for the studio default.')
    with session_factory.begin() as s:
        if body.google_model and (
            not image_model('google', body.google_model)['catalogued']
            or is_hidden_model(s, 'google', body.google_model)
        ):
            raise ValueError('Choose an active Nano Banana model.')
        if is_custom_provider_id(body.new_card_provider):
            spec = custom_provider_spec(body.new_card_provider)
            if not spec or not spec.operations & IMAGE_OPERATIONS:
                raise ValueError('Choose a configured image provider for new cards.')
        if body.openai_model and is_hidden_model(s, 'openai', body.openai_model):
            raise ValueError('Activate this model in Manage models before selecting it as the studio default.')
        row = s.get(Record, 'settings')
        previous = row.body if row else {}
        if body.prompt_target and body.prompt_target.model_dump() != previous.get('prompt_target'):
            resolve_writing_choice(s, TEXT_OUTPUT, body.prompt_target.model_dump())
        if body.comfyui_workflow and body.comfyui_workflow != previous.get('comfyui_workflow'):
            workflow = s.get(Record, body.comfyui_workflow)
            if not workflow or workflow.kind != 'workflow':
                raise ValueError('Choose an imported workflow.')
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
    providers = {provider for provider, _ in keys}
    catalog_keys = {
        (provider_id, model['id'])
        for provider_id, provider in catalog.items()
        if provider_id in providers
        for model in provider.get('models', []) if image_candidate(model)
    }
    if any(key not in catalog_keys for key in keys):
        raise ValueError('Model preferences contain an unknown catalog model.')
    if set(keys) != catalog_keys:
        raise ValueError('Model preferences must include every image model for each submitted provider. Reload and try again.')
    if not entries or ('openai' in providers and not any(
        item['provider'] == 'openai' and item['active'] for item in entries
    )):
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


