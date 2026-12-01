"""Compare a card with two immutable preset revisions without guessing defaults."""
from copy import deepcopy
import json
from fastapi import HTTPException
from .domain import PRESETS, CardIn

FIELDS = ('title', 'prompt', 'provider', 'model_override', 'workflow_id')


def same_value(left, right):
    # Python considers True == 1; JSON settings must preserve their types.
    return json.dumps(left, sort_keys=True, separators=(',', ':')) == json.dumps(right, sort_keys=True, separators=(',', ':'))


def preset_history(session, source):
    from .service import get
    preset_id = source['preset_id']
    if preset_id.startswith('builtin:'):
        title = preset_id[8:]
        if title not in PRESETS: raise HTTPException(404, 'Preset no longer exists.')
        return [{'revision': 1, 'preset': {'title': title, 'prompt': PRESETS[title]}}]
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
    proposed = latest['preset']
    changes = []

    def compare(key, old_present, old, current_present, current, new_present, new):
        if old_present == new_present and (not old_present or same_value(old, new)): return
        removed = old_present and not new_present
        conflict = not old_present or not current_present or not same_value(current, old)
        changes.append({'key': key, 'previous_specified': old_present, 'previous': old if old_present else None,
                        'current_specified': current_present, 'current': current if current_present else None,
                        'proposed_specified': new_present, 'proposed': new if new_present else None,
                        'removed': removed, 'conflict': conflict, 'default_apply': new_present and not conflict})

    for field in FIELDS:
        old_present = field in original and original[field] is not None
        new_present = field in proposed and proposed[field] is not None
        compare('field:' + field, old_present, original.get(field), field in card, card.get(field),
                new_present, proposed.get(field))
    old_params = original.get('parameters') or {}
    new_params = proposed.get('parameters') or {}
    current_params = card.get('parameters') or {}
    for key in sorted(old_params.keys() | new_params.keys()):
        compare('parameter:' + key, key in old_params, old_params.get(key), key in current_params,
                current_params.get(key), key in new_params, new_params.get(key))
    return {'preset_id': source['preset_id'], 'source_revision': source['revision'],
            'target_revision': latest['revision'], 'changes': changes}


def apply(session, card, target_revision, selected):
    result = review(session, card)
    if target_revision != result['target_revision']:
        raise HTTPException(409, 'The preset changed. Review the latest version before applying.')
    changes = {item['key']: item for item in result['changes']}
    if len(set(selected)) != len(selected) or any(key not in changes or not changes[key]['proposed_specified'] for key in selected):
        raise ValueError('The selected preset changes are invalid.')
    data = deepcopy(card)
    for key in selected:
        value = deepcopy(changes[key]['proposed'])
        if key.startswith('field:'): data[key[6:]] = value
        else: data.setdefault('parameters', {})[key[10:]] = value
    data['preset_source'] = {**data['preset_source'], 'revision': target_revision}
    CardIn.model_validate({key: data[key] for key in CardIn.model_fields if key in data})
    return data
