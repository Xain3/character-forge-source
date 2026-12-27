"""Shared operations used by related feature services."""
import logging
from fastapi import HTTPException
from ..reference_links import protect_linked_images
from .. import linked_persistence
from ..db import Record, records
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


def delete_gallery_assets(mark_edited, require_no_linked_dependents, s, project_id, items, additional_deleting=()):
    deleting = {item.id for item in items} | set(additional_deleting)
    runs = records(s, 'run', project_id)
    protect_linked_images(s, deleting)
    all_assets = records(s, 'asset')
    all_runs = records(s, 'run')
    for item in items:
        if item.project_id != project_id or item.body.get('role') not in ('source', 'output', 'finished'):
            raise HTTPException(409, 'An image is no longer available in this gallery. Review your choices again.')
        if item.body.get('role') == 'source':
            if linked_persistence._state(get(s, project_id, 'project')) is not None:
                raise HTTPException(409, 'Use the linked reference endpoint for this character.')
            require_no_linked_dependents(s, project_id, item.id, 'reference')
        path = item.body['path']
        if any(any(ref.get('id') == item.id or ref.get('path') == path for ref in (run.body.get('snapshot') or {}).get('references', [])) for run in all_runs):
            raise ValueError('This image is used by a saved generation and cannot be deleted.')
        if any(run.body.get('selected') == item.id and any(child.body.get('parent_run_id') == run.id and (child.body.get('status') in ACTIVE or child.body.get('worker_in_flight')) for child in runs) for run in runs):
            raise ValueError('This image is needed by a pending dependent generation.')
        if any(other.id not in deleting and retains_asset_file(other, path) for other in all_assets):
            raise ValueError('This image file is used by another asset and cannot be deleted.')
    for item in items:
        for run in runs:
            if item.id not in run.body.get('outputs', []): continue
            remaining = [output for output in run.body['outputs'] if output != item.id]
            run.body = {**run.body, 'outputs': remaining,
                        'preview': run.body.get('preview') if remaining else None,
                        'selected': None if run.body.get('selected') == item.id else run.body.get('selected')}
        item.body = {**item.body, 'role': 'deleted', 'folder_cleanup_pending': True}
        for preview in records(s, 'card_preview', project_id):
            if preview.body.get('asset_id') == item.id: s.delete(preview)
    if items:
        mark_edited(s, project_id)


def cleanup_deleted_folder_assets(data_dir, session_factory):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        assets = records(s, 'asset')
        pending = [asset for asset in assets if asset.body.get('role') == 'deleted' and asset.body.get('folder_cleanup_pending')]
        if not pending: return
        runs = records(s, 'run')
        for asset in pending:
            path = asset.body['path']
            if any(other.id != asset.id and retains_asset_file(other, path) for other in assets):
                continue
            if any(any(ref.get('id') == asset.id or ref.get('path') == path for ref in (run.body.get('snapshot') or {}).get('references', [])) for run in runs):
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


