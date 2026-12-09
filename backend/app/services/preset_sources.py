"""Shared operations used by related feature services."""
from copy import deepcopy
from .. import builtin_presets
from ..service import get

def validate_preset_source(s, source, *, allow_archived=False):
    if not source: return
    preset_id, revision = source['preset_id'], source['revision']
    if preset_id.startswith('builtin:'):
        item = builtin_presets.find(preset_id)
        if item.get('archived') and not allow_archived: raise ValueError('Restore the archived preset before creating cards from it.')
        if not any(version['revision'] == revision for version in item['revisions']): raise ValueError('Preset version not found.')
        return
    row = get(s, preset_id, 'primitive_preset')
    if row.body.get('archived_at') and not allow_archived:
        raise ValueError('Restore the archived preset before creating cards from it.')
    if not any(item['revision'] == revision for item in row.body['revisions']):
        raise ValueError('Preset version not found.')


def retain_preset_source(data, original, trusted=None):
    source = original.get('preset_source')
    requested = data.get('preset_source')
    if requested is not None and requested != source:
        verified = trusted.get('preset_source') if trusted else None
        if not source or requested.get('preset_id') != source.get('preset_id') or requested != verified:
            raise ValueError('An existing card cannot change its preset source without a verified revision.')
        source = verified
    data['preset_source'] = deepcopy(source)


