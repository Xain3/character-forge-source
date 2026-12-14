"""Primitive preset catalog operations and revisions."""
from copy import deepcopy
from datetime import datetime, timezone
from uuid import uuid4
from fastapi import HTTPException
from .. import saved_cards as library, builtin_presets
from ..db import Record, records
from ..domain import PrimitivePresetIn, PrimitivePresetRevisionIn, PresetArchiveIn, BuiltinPresetMutationIn, PresetCleanupIn
from ..service import get


def require_developer_mode(enabled):
    if not enabled:
        raise HTTPException(status_code=403, detail='Developer mode is disabled.')

def primitive_preset_detail(row):
    revisions = deepcopy(row.body['revisions'])
    return {'id': row.id, 'builtin': False, 'archived': bool(row.body.get('archived_at')), 'purged': bool(row.body.get('purged_at')),
            'edit_version': library.version(row.body),
            'revision': revisions[-1]['revision'], 'preset': deepcopy(revisions[-1]['preset']),
            'revisions': revisions}


def update_builtin_archive(id, developer, body, archived):
    require_developer_mode(developer)
    if body is None: raise HTTPException(400, 'Confirm the built-in preset change before writing the catalog.')
    with builtin_presets.edit(body.catalog_hash, body.confirmed) as catalog:
        item = next((entry for entry in catalog['presets'] if entry['id'] == id), None)
        if item is None: raise HTTPException(404, 'Built-in preset not found.')
        item['archived'] = archived
    return {'id': id, 'archived': archived}


def contains_preset_reference(value, preset_id):
    if isinstance(value, dict):
        source = value.get('preset_source')
        return (isinstance(source, dict) and source.get('preset_id') == preset_id) or any(contains_preset_reference(item, preset_id) for item in value.values())
    if isinstance(value, list): return any(contains_preset_reference(item, preset_id) for item in value)
    return False


def presets(session_factory):
    return {item['id'][8:]: item['revisions'][-1]['preset']['prompt'] for item in builtin_presets.items()}


def primitive_presets(session_factory, developer: bool, include_archived: bool = False):
    catalog, catalog_hash = builtin_presets.read()
    developer = developer
    builtins = []
    for item in catalog['presets']:
        if item.get('archived') and not include_archived: continue
        history = deepcopy(item['revisions'])
        builtins.append({'id': item['id'], 'builtin': True, 'archived': bool(item.get('archived')),
                         'revision': history[-1]['revision'], 'preset': history[-1]['preset'],
                         'revisions': history if developer else [history[-1]],
                         'catalog_hash': catalog_hash if developer else None,
                         'catalog_writable': builtin_presets.available() if developer else False})
    with session_factory() as s:
        custom = [primitive_preset_detail(row) for row in records(s, 'primitive_preset')
                  if (include_archived or not row.body.get('archived_at')) and (include_archived or not row.body.get('purged_at'))]
        return builtins + custom


def create_primitive_preset(session_factory, body: PrimitivePresetIn):
    preset = body.model_dump(exclude_unset=True)
    with session_factory.begin() as s:
        row = Record(kind='primitive_preset', body={'revisions': [{'revision': 1, 'preset': preset}]})
        s.add(row); s.flush()
        return primitive_preset_detail(row)


def revise_primitive_preset(session_factory, id: str, body: PrimitivePresetRevisionIn, developer: bool):
    if id.startswith('builtin:'):
        require_developer_mode(developer)
        with builtin_presets.edit(body.catalog_hash, body.confirmed) as catalog:
            item = next((entry for entry in catalog['presets'] if entry['id'] == id), None)
            if item is None: raise HTTPException(404, 'Built-in preset not found.')
            if item.get('archived'): raise HTTPException(409, 'Restore the preset before editing it.')
            history = item['revisions']
            if history[-1]['revision'] != body.base_revision: raise HTTPException(409, 'Preset changed. Reload before saving; your draft has been kept.')
            preset = body.model_dump(exclude_unset=True, exclude={'base_revision', 'revision_name', 'name', 'reset_proposals', 'catalog_hash', 'confirmed'})
            resets = [proposal.model_dump(exclude_unset=True) for proposal in body.reset_proposals]
            if preset == history[-1]['preset'] and not resets: raise ValueError('The preset has not changed.')
            revision_name = body.revision_name or body.name
            revision = {'revision': history[-1]['revision'] + 1, 'preset': preset, 'reset_proposals': resets}
            if revision_name and revision_name.strip():
                revision['name'] = revision_name.strip()
            history.append(revision)
        return {'id': id, 'revision': history[-1]['revision']}
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        row = get(s, id, 'primitive_preset')
        if row.body.get('archived_at'): raise HTTPException(409, 'Restore the preset before editing it.')
        history = deepcopy(row.body['revisions'])
        if history[-1]['revision'] != body.base_revision:
            raise HTTPException(409, 'Preset changed. Reload before saving; your draft has been kept.')
        preset = body.model_dump(exclude_unset=True, exclude={'base_revision', 'revision_name', 'name', 'reset_proposals', 'catalog_hash', 'confirmed'})
        resets = [proposal.model_dump(exclude_unset=True) for proposal in body.reset_proposals]
        if preset == history[-1]['preset'] and not resets: raise ValueError('The preset has not changed.')
        revision_name = body.revision_name or body.name
        revision = {'revision': history[-1]['revision'] + 1, 'preset': preset, 'reset_proposals': resets}
        if revision_name and revision_name.strip():
            revision['name'] = revision_name.strip()
        history.append(revision)
        row.body = {**row.body, 'revisions': history}
        return primitive_preset_detail(row)


def archive_primitive_preset(session_factory, id: str, developer: bool, body: PresetArchiveIn | None = None):
    if id.startswith('builtin:'): return update_builtin_archive(id, developer, body, True)
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        row = get(s, id, 'primitive_preset')
        if body and body.base_version is not None and body.base_version != library.version(row.body): raise HTTPException(409, 'Preset changed. Reload before changing its archive state.')
        if row.body.get('purged_at'): raise HTTPException(409, 'This preset was permanently cleaned up.')
        if not row.body.get('archived_at'):
            row.body = {**row.body, 'archived_at': datetime.now(timezone.utc).isoformat()}
        return primitive_preset_detail(row)


def restore_primitive_preset(session_factory, id: str, developer: bool, body: PresetArchiveIn | None = None):
    if id.startswith('builtin:'): return update_builtin_archive(id, developer, body, False)
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        row = get(s, id, 'primitive_preset')
        if body and body.base_version is not None and body.base_version != library.version(row.body): raise HTTPException(409, 'Preset changed. Reload before changing its archive state.')
        if row.body.get('purged_at'): raise HTTPException(409, 'This preset was permanently cleaned up.')
        row.body = {key: value for key, value in row.body.items() if key != 'archived_at'}
        return primitive_preset_detail(row)


def promote_primitive_preset(session_factory, id: str, body: BuiltinPresetMutationIn, developer: bool):
    require_developer_mode(developer)
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        row = get(s, id, 'primitive_preset')
        if row.body.get('archived_at'): raise HTTPException(409, 'Restore the preset before promotion.')
        if body.source_revision != row.body['revisions'][-1]['revision']: raise HTTPException(409, 'The custom preset changed. Review it again before promotion.')
        preset = deepcopy(row.body['revisions'][-1]['preset'])
        builtin_id = 'builtin:' + uuid4().hex
        with builtin_presets.edit(body.catalog_hash, body.confirmed) as catalog:
            catalog['presets'].append({'id': builtin_id, 'archived': False, 'revisions': [{'revision': 1, 'preset': preset}]})
    return {'id': builtin_id, 'revision': 1}


def cleanup_primitive_preset(session_factory, id: str, body: PresetCleanupIn):
    if id.startswith('builtin:'): raise HTTPException(403, 'Built-in presets cannot be permanently removed.')
    if not body.confirmed: raise HTTPException(400, 'Confirm permanent cleanup first.')
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        row = get(s, id, 'primitive_preset')
        if library.version(row.body) != body.base_version: raise HTTPException(409, 'Preset changed. Reload before cleaning it up.')
        if not row.body.get('archived_at'): raise HTTPException(409, 'Only archived custom presets can be cleaned up.')
        referenced = any(other.id != row.id and contains_preset_reference(other.body, id) for other in s.query(Record).all())
        if referenced and row.body.get('purged_at'): raise HTTPException(409, 'Preset history is still referenced and cannot be removed.')
        if referenced: row.body = {**row.body, 'purged_at': datetime.now(timezone.utc).isoformat()}
        else: s.delete(row)
        return {'ok': True, 'history_retained': referenced}


