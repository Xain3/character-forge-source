"""Compare a card with two immutable preset revisions without guessing defaults."""
from copy import deepcopy
from hashlib import sha256
import json
from fastapi import HTTPException
from .domain import CardIn, PresetResetProposal
from . import builtin_presets
from .image_export import ExportSettings

FIELDS = ('title', 'prompt', 'provider', 'model_override', 'workflow_id', 'tags', 'export_options')


def same_value(left, right):
    # Python considers True == 1; JSON settings must preserve their types.
    return json.dumps(left, sort_keys=True, separators=(',', ':')) == json.dumps(right, sort_keys=True, separators=(',', ':'))


def effective_preset(preset):
    value = deepcopy(preset)
    if value.get('workflow_id') and not value.get('provider'): value['provider'] = 'comfyui'
    return value


def preset_history(session, source):
    from .service import get
    preset_id = source['preset_id']
    if preset_id.startswith('builtin:'):
        return deepcopy(builtin_presets.find(preset_id)['revisions'])
    row = get(session, preset_id, 'primitive_preset')
    return deepcopy(row.body['revisions'])


def review(session, card):
    source = card.get('preset_source')
    if not source: raise HTTPException(400, 'This card has no preset source.')
    history = preset_history(session, source)
    original = next((item['preset'] for item in history if item['revision'] == source['revision']), None)
    if original is None: raise HTTPException(409, 'The original preset version is unavailable.')
    latest = history[-1]
    if source['revision'] >= latest['revision']: raise HTTPException(409, 'This card already uses the latest preset version.')
    original = effective_preset(original)
    proposed = effective_preset(latest['preset'])
    changes = []

    def compare(key, old_present, old, current_present, current, new_present, new):
        if old_present == new_present and (not old_present or same_value(old, new)): return
        removed = old_present and not new_present
        conflict = not old_present or not current_present or not same_value(current, old)
        changes.append({'key': key, 'setting': key, 'previous_specified': old_present, 'previous': old if old_present else None,
                        'current_specified': current_present, 'current': current if current_present else None,
                        'proposed_specified': new_present, 'proposed': new if new_present else None,
                        'removed': removed, 'conflict': conflict, 'default_apply': new_present and not conflict})

    for field in FIELDS:
        old_present = field in original and original[field] is not None
        new_present = field in proposed and proposed[field] is not None
        old_value, new_value = original.get(field), proposed.get(field)
        if field == 'export_options':
            if old_present: old_value = ExportSettings.model_validate(old_value).model_dump()
            if new_present: new_value = ExportSettings.model_validate(new_value).model_dump()
        compare('field:' + field, old_present, old_value, field in card, card.get(field), new_present, new_value)
    old_params = original.get('parameters') or {}
    new_params = proposed.get('parameters') or {}
    current_params = card.get('parameters') or {}
    for key in sorted(old_params.keys() | new_params.keys()):
        compare('parameter:' + key, key in old_params, old_params.get(key), key in current_params,
                current_params.get(key), key in new_params, new_params.get(key))
    for version in history:
        if not source['revision'] < version['revision'] <= latest['revision']: continue
        for index, proposal in enumerate(version.get('reset_proposals', [])):
            proposal = PresetResetProposal.model_validate(proposal).model_dump(exclude_unset=True)
            setting = proposal['setting']
            is_parameter = setting.startswith('parameter:')
            name = setting[10:] if is_parameter else setting[6:]
            values = current_params if is_parameter else card
            previous_values = old_params if is_parameter else original
            changes.append({'key': f"reset:{version['revision']}:{index}", 'setting': setting,
                            'previous_specified': name in previous_values, 'previous': previous_values.get(name),
                            'current_specified': name in values, 'current': values.get(name),
                            'proposed_specified': True, 'proposed': deepcopy(proposal.get('value')),
                            'removed': False, 'conflict': True, 'default_apply': False,
                            'reset': True, 'inherit': proposal['action'] == 'inherit',
                            'reason': proposal['reason'], 'reset_revision': version['revision']})
    history_version = sha256(json.dumps(history, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    return {'preset_id': source['preset_id'], 'preset_version': history_version, 'source_revision': source['revision'],
            'target_revision': latest['revision'], 'changes': changes}


def apply(session, card, target_revision, selected, confirm_resets=False, preset_version=None):
    result = review(session, card)
    if target_revision != result['target_revision']:
        raise HTTPException(409, 'The preset changed. Review the latest version before applying.')
    if preset_version != result['preset_version']:
        raise HTTPException(409, 'The preset history changed. Review the update again.')
    changes = {item['key']: item for item in result['changes']}
    if len(set(selected)) != len(selected) or any(key not in changes or not changes[key]['proposed_specified'] for key in selected):
        raise ValueError('The selected preset changes are invalid.')
    selected_changes = [changes[key] for key in selected]
    if len({item['setting'] for item in selected_changes}) != len(selected_changes):
        raise ValueError('Choose only one proposed change per setting.')
    if any(item.get('reset') for item in selected_changes) and not confirm_resets:
        raise ValueError('Confirm the selected compatibility resets before applying them.')
    data = deepcopy(card)
    for change in selected_changes:
        key = change['setting']
        value = deepcopy(change['proposed'])
        if change.get('reset') and change.get('inherit'):
            if key.startswith('parameter:'): data.setdefault('parameters', {}).pop(key[10:], None)
            else: data[key[6:]] = 'openai' if key == 'field:provider' else [] if key == 'field:tags' else None
        elif key.startswith('field:'): data[key[6:]] = value
        else: data.setdefault('parameters', {})[key[10:]] = value
    from .model_resolution import uses_workflows
    if not uses_workflows(data.get('provider', 'openai')) and data.get('workflow_id'):
        raise ValueError('The OpenAI provider cannot use a ComfyUI workflow. Keep the ComfyUI provider or explicitly reset the workflow before applying this update.')
    data['preset_source'] = {**data['preset_source'], 'revision': target_revision}
    normalized = CardIn.model_validate({key: data[key] for key in CardIn.model_fields if key in data}).model_dump()
    for change in selected_changes:
        if change['setting'].startswith('field:'):
            field = change['setting'][6:]
            data[field] = normalized[field]
    return data
