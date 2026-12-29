"""Shared operations used by related feature services."""
import logging
from fastapi import HTTPException
from sqlalchemy import func, true
from ..reference_links import protect_linked_images
from .. import linked_persistence
from ..db import Record, records, run_states
from ..service import ACTIVE, get

def folder_scope(s, scope):
    if scope == 'characters': return 'character_folder', None
    get(s, scope, 'project')
    return 'gallery_folder', scope


def scoped_folders(s, kind, project_id):
    return [row for row in records(s, kind) if row.project_id == project_id]


def folder_by_id(s, kind, project_id, folder_id):
    folder = s.get(Record, folder_id)
    if not folder or folder.kind != kind or folder.project_id != project_id:
        raise HTTPException(404, 'Folder not found.')
    return folder


def folder_name_available(scoped_folders, s, kind, project_id, name, except_id=None):
    if any(row.id != except_id and row.body['name'].casefold() == name.casefold() for row in scoped_folders(s, kind, project_id)):
        raise ValueError('A folder with this name already exists.')


def retains_asset_file(asset, path):
    body = asset.body
    if body.get('path') != path or body.get('role') == 'deleted':
        return False
    # Archived reuse records are associations. Saved snapshots protect their files separately.
    return not (body.get('role') == 'archived' and body.get('origin_asset_id'))


def _file_protections(s, items):
    """Match history globally, by both identity and path, without loading snapshots."""
    ids = {item.id for item in items}
    paths = {item.body['path'] for item in items}
    refs = func.json_each(Record.body, '$.snapshot.references').table_valued('value')
    key = func.json_extract(refs.c.value, '$.id')
    path = func.json_extract(refs.c.value, '$.path')
    matches = s.query(key, path).select_from(Record).join(refs, true()).filter(
        Record.kind == 'run', key.in_(ids) | path.in_(paths)
    ).distinct().all()
    others = s.query(Record).filter(Record.kind == 'asset', Record.id.notin_(ids),
                                     Record.body['path'].as_string().in_(paths))
    shared = {row.body['path'] for row in others if retains_asset_file(row, row.body['path'])}
    return {key for key, _ in matches}, {path for _, path in matches}, shared


def delete_gallery_assets(mark_edited, require_no_linked_dependents, s, project_id, items, reviewed_sources=()):
    deleting = {item.id for item in items}
    protect_linked_images(s, deleting | {item.id for item in reviewed_sources})
    local = [item for item in reviewed_sources if item.project_id == project_id] + items
    if not local:
        return
    for item in items:
        if item.project_id != project_id or item.body.get('role') not in ('source', 'output', 'finished'):
            raise HTTPException(409, 'An image is no longer available in this gallery. Review your choices again.')
        if item.body.get('role') == 'source':
            if linked_persistence._state(get(s, project_id, 'project')) is not None:
                raise HTTPException(409, 'Use the linked reference endpoint for this character.')
            require_no_linked_dependents(s, project_id, item.id, 'reference')
    saved_ids, saved_paths, shared = _file_protections(s, local)
    states = run_states(s, project_id)
    pending = {body.get('parent_run_id') for body in states.values()
               if body.get('status') in ACTIVE or body.get('worker_in_flight')}
    needed = {body.get('selected') for key, body in states.items() if key in pending}
    for item in local:
        path = item.body['path']
        if item.id in saved_ids or path in saved_paths:
            raise ValueError('This image is used by a saved generation and cannot be deleted.')
        if item.id in needed:
            raise ValueError('This image is needed by a pending dependent generation.')
        if path in shared:
            raise ValueError('This image file is used by another asset and cannot be deleted.')
    affected = [key for key, body in states.items() if not deleting.isdisjoint(body.get('outputs', []))]
    if affected:
        for run in s.query(Record).filter(Record.id.in_(affected)):
            remaining = [output for output in run.body['outputs'] if output not in deleting]
            run.body = {**run.body, 'outputs': remaining,
                        'preview': run.body.get('preview') if remaining else None,
                        'selected': None if run.body.get('selected') in deleting else run.body.get('selected')}
    for item in items:
        item.body = {**item.body, 'role': 'deleted', 'folder_cleanup_pending': True}
    if items:
        for preview in records(s, 'card_preview', project_id):
            if preview.body.get('asset_id') in deleting: s.delete(preview)
        mark_edited(s, project_id)


def cleanup_deleted_folder_assets(data_dir, session_factory):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        pending = s.query(Record).filter(
            Record.kind == 'asset', Record.body['role'].as_string() == 'deleted',
            Record.body['folder_cleanup_pending'].as_boolean().is_(True),
        ).all()
        if not pending: return
        saved_ids, saved_paths, shared = _file_protections(s, pending)
        for asset in pending:
            path = asset.body['path']
            if path in shared or asset.id in saved_ids or path in saved_paths:
                continue
            try:
                asset_dir = data_dir / 'assets'
                file_path = asset_dir / path
                if file_path.resolve().parent != asset_dir.resolve():
                    logging.getLogger(__name__).warning('Invalid deleted image path %s', path)
                    continue
                file_path.unlink(missing_ok=True)
            except OSError:
                logging.getLogger(__name__).exception('Could not remove deleted image file %s', path)
                continue
            asset.body = {key: value for key, value in asset.body.items() if key != 'folder_cleanup_pending'}


def selected_gallery_assets(s, project_id, ids):
    get(s, project_id, 'project')
    assets = {asset.id: asset for asset in records(s, 'asset', project_id)}
    if any(asset_id not in assets or assets[asset_id].body.get('role') not in ('source', 'output', 'finished') for asset_id in ids):
        raise HTTPException(409, 'An image is no longer available in this gallery. Review your choices again.')
    return [assets[asset_id] for asset_id in ids]


