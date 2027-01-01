"""Resolve and preview one revision without changing its source or contacting a provider."""
from copy import deepcopy
from hashlib import sha256
import json

from ..db import serialize
from ..domain import ModelChoice, project_prompt
from ..model_resolution import (
    IMAGE_EDITING, custom_provider_spec, get_provider, image_model, provider_inventory,
    resolve_snapshot_target, uses_workflows,
)
from ..service import get, settings, snapshot, validate_submission
from .linked_support import resolve_project_card


def revision_snapshot(s, original, source, request_only):
    if original.body.get('origin') == 'upload':
        card, view = resolve_project_card(s, original.project_id, original.body['card_id'])
        snap = snapshot(s, card, linked_view=view, allow_missing_target=True)
    else:
        snap = deepcopy(original.body['snapshot'])
    refs = [] if request_only else [r for r in snap['references'] if r['role'] != 'source']
    snap['references'] = [source, *refs]
    custom = custom_provider_spec(snap.get('provider') or snap['card']['provider'])
    editing = custom and custom.operation_models.get(IMAGE_EDITING)
    # A revision edits an image, so an inherited custom model follows the editing choice.
    if editing and not snap['card'].get('model_override') and editing != snap.get('model'):
        snap.update(model=editing, model_metadata=image_model(custom.id, editing))
    return snap


def replace_revision_target(s, snap, choice, *, config, inventory):
    """Retarget only the new snapshot. Never accept client metadata, URLs or graphs."""
    provider = next((p for p in inventory if p['id'] == choice.provider), None)
    if not provider or not provider['configured'] or not provider['operations']['image_editing']['available']:
        raise ValueError('Choose a configured image editing provider.')
    workflow = uses_workflows(choice.provider)
    options = provider['workflows' if workflow else 'models']
    selected = next((m for m in options if m['id'] == choice.model and m.get('active', True)), None)
    if not selected:
        raise ValueError('Choose an active model or imported workflow.')

    snap.pop('comfyui_url', None)
    snap.pop('model_metadata', None)
    snap.pop('provider_info', None)
    snap.update(provider=choice.provider, model=None, workflow=None)
    custom = custom_provider_spec(choice.provider)
    if custom:
        snap['provider_info'] = dict(custom.provenance)
    card = snap['card']
    card.update(provider=choice.provider, model_override=None, workflow_id=None, parameters={})
    if workflow:
        card['workflow_id'] = choice.model
        snap['workflow'] = deepcopy(serialize(get(s, choice.model, 'workflow')))
        snap['comfyui_url'] = config['comfyui_url']
    else:
        card['model_override'] = snap['model'] = choice.model
        snap['model_metadata'] = image_model(choice.provider, choice.model)
        card['parameters'] = {
            key: deepcopy(field['default']) for key, field in selected.get('parameters', {}).items()
            if 'default' in field
        }


def review_version(run_id, snap, request_only):
    """Bind the preview to the effective destination and inputs, excluding new feedback."""
    card = snap['card']
    context = None if request_only else project_prompt(snap['instructions'], snap['project'], card['prompt'])
    # The source is a placeholder at preview time. revise checks output membership separately.
    reviewed = {
        'run': run_id, 'context': context, 'references': snap['references'][1:],
        'provider': snap.get('provider') or card['provider'], 'model': snap.get('model'),
        'metadata': snap.get('model_metadata'), 'parameters': card.get('parameters', {}),
        'workflow': snap.get('workflow'), 'comfyui_url': snap.get('comfyui_url'),
        **({'provider_info': snap['provider_info']} if 'provider_info' in snap else {}),
    }
    return sha256(json.dumps(reviewed, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def validate_edit(original, snap, *, require_credentials=True):
    # Only historical generated runs may use the legacy snapshot model fallback.
    if original.body.get('origin') == 'upload' and not snap.get('model') and get_provider(snap['provider']).requires_model_id:
        raise ValueError('No active image model for this card. Choose a replacement.')
    validate_submission(snap)
    if require_credentials:
        resolve_snapshot_target(snap, require_credentials=True)


def edit_options(session_factory, run_id, request_only):
    with session_factory() as s:
        original = get(s, run_id, 'run')
        if not original.body.get('outputs'):
            raise ValueError('Choose a run with an output to edit.')
        # Compatibility depends on roles, not on the chosen output's file.
        snap = revision_snapshot(s, original, {'role': 'source', 'path': 'preview'}, request_only)
        config = settings(s)
        inventory = provider_inventory(s, studio_settings=config)
        current_provider = snap.get('provider') or snap['card']['provider']
        current = next((p for p in inventory if p['id'] == current_provider), None)
        workflow = snap.get('workflow') or {}
        model = snap.get('model')
        current_model = next((m for m in (current or {}).get('models', []) if m['id'] == model), {})
        reason = None
        try:
            validate_edit(original, snap)
        except ValueError as exc:
            reason = str(exc)
        result = {
            'provider_id': current_provider,
            'provider': current['name'] if current else current_provider,
            'label': workflow.get('name') or current_model.get('alias') or current_model.get('label') or model,
            'hidden': current_model.get('active') is False,
            'retiring': current_model.get('status') == 'retiring',
            'roles': [r['role'] for r in snap['references']],
            'parameters': snap['card'].get('parameters', {}),
            'reason': reason,
            'review_version': review_version(run_id, snap, request_only) if not reason else None,
            'choices': [],
        }
        if not reason:
            return result
        for provider in inventory:
            if not provider['operations']['image_editing']['available']:
                continue
            for entry in provider.get('workflows', provider.get('models', [])):
                if not entry.get('active', True):
                    continue
                choice = ModelChoice(provider=provider['id'], model=entry['id'])
                candidate = {**snap, 'card': dict(snap['card'])}
                try:
                    replace_revision_target(s, candidate, choice, config=config, inventory=inventory)
                    validate_edit(original, candidate)
                except ValueError:
                    continue
                result['choices'].append({
                    'target': choice.model_dump(),
                    'review_version': review_version(run_id, candidate, request_only),
                    'provider': provider['name'],
                    'label': entry.get('alias') or entry.get('label') or entry['id'],
                    'parameters': candidate['card']['parameters'],
                })
        return result
