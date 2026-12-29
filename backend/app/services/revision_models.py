"""Resolve and preview one revision without changing its source or contacting a provider."""
from copy import deepcopy

from ..db import serialize
from ..domain import ModelChoice
from ..model_resolution import (
    image_model, provider_inventory, resolve_snapshot_target, uses_workflows,
)
from ..service import get, settings, snapshot, validate_submission
from .linked_support import resolve_project_card


def revision_snapshot(s, original, source, request_only):
    if original.body.get('origin') == 'upload':
        card, view = resolve_project_card(s, original.project_id, original.body['card_id'])
        snap = snapshot(s, card, linked_view=view, allow_missing_workflow=True)
    else:
        snap = deepcopy(original.body['snapshot'])
    refs = [] if request_only else [r for r in snap['references'] if r['role'] != 'source']
    snap['references'] = [source, *refs]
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
    snap.update(provider=choice.provider, model=None, workflow=None)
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
    resolve_snapshot_target(snap, require_credentials=True)


def validate_edit(snap):
    validate_submission(snap)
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
            validate_edit(snap)
        except ValueError as exc:
            reason = str(exc)
        result = {
            'provider': current['name'] if current else current_provider,
            'label': workflow.get('name') or current_model.get('alias') or current_model.get('label') or model,
            'hidden': current_model.get('active') is False,
            'retiring': current_model.get('status') == 'retiring',
            'roles': [r['role'] for r in snap['references']],
            'parameters': snap['card'].get('parameters', {}),
            'reason': reason,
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
                    validate_submission(candidate)
                except ValueError:
                    continue
                result['choices'].append({
                    'target': choice.model_dump(),
                    'provider': provider['name'],
                    'label': entry.get('alias') or entry.get('label') or entry['id'],
                    'parameters': candidate['card']['parameters'],
                })
        return result
