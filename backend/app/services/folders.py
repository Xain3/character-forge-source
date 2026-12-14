"""Folder membership and deletion operations."""
import logging
from datetime import datetime, timezone

from fastapi import HTTPException

from .. import linked_persistence, recovery_snapshot
from ..db import Record, records, serialize
from ..service import ACTIVE, get
from .dependencies import GalleryDependencies
from . import folder_support, linked_support

def list_folders(deps: GalleryDependencies, scope: str):
    with deps.session_factory() as s:
        kind, project_id = folder_support.folder_scope(s, scope)
        return [serialize(row) for row in deps.scoped_folders(s, kind, project_id)]


def create_folder(deps: GalleryDependencies, scope: str, body):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        kind, project_id = folder_support.folder_scope(s, scope)
        deps.folder_name_available(s, kind, project_id, body.name)
        row = Record(kind=kind, project_id=project_id, body={'name': body.name, 'item_ids': []})
        s.add(row); s.flush()
        return serialize(row)


def rename_folder(deps: GalleryDependencies, scope: str, folder_id: str, body):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        kind, project_id = folder_support.folder_scope(s, scope)
        row = deps.folder_by_id(s, kind, project_id, folder_id)
        deps.folder_name_available(s, kind, project_id, body.name, row.id)
        row.body = {**row.body, 'name': body.name}
        return serialize(row)


def set_folder_memberships(deps: GalleryDependencies, scope: str, item_id: str, body):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        kind, project_id = folder_support.folder_scope(s, scope)
        item = get(s, item_id, 'project' if kind == 'character_folder' else 'asset')
        if kind == 'gallery_folder':
            local_gallery_item = item.project_id == project_id and item.body.get('role') in ('source', 'output', 'finished')
            linked_reference = False
            project = get(s, project_id, 'project')
            if item.project_id != project_id and linked_persistence._state(project) is not None:
                try:
                    linked_reference = item_id in linked_persistence.read(s, project_id).resolved.references
                except linked_persistence.LinkedConflict as exc:
                    raise HTTPException(409, str(exc)) from exc
            if not local_gallery_item and not linked_reference:
                raise ValueError('Choose an image from this character’s gallery.')
        folders = deps.scoped_folders(s, kind, project_id)
        selected = set(body.folder_ids)
        current = {folder.id for folder in folders if item_id in folder.body.get('item_ids', [])}
        if body.expected_folder_ids is not None and set(body.expected_folder_ids) != current:
            raise HTTPException(409, 'Folder memberships changed. Close and reopen the editor, then try again.')
        if not selected.issubset({folder.id for folder in folders}):
            raise ValueError('Choose folders from the same library.')
        for folder in folders:
            ids = [member_id for member_id in folder.body.get('item_ids', []) if member_id != item_id]
            if folder.id in selected: ids.append(item_id)
            folder.body = {**folder.body, 'item_ids': ids}
    return {'ok': True}


def delete_folder(deps: GalleryDependencies, scope: str, folder_id: str):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        kind, project_id = folder_support.folder_scope(s, scope)
        s.delete(deps.folder_by_id(s, kind, project_id, folder_id))
    return {'ok': True}


def delete_folder_contents(deps: GalleryDependencies, scope: str, folder_id: str, body):
    snapshots = []
    try:
        result = _delete_folder_contents(deps, scope, folder_id, body, snapshots)
        if snapshots:
            recovery_snapshot.cleanup_after_commit(session_factory=deps.session_factory, data_dir=deps.data_dir)
        return result
    except Exception:
        recovery_snapshot.discard_created(snapshots)
        raise


def _delete_folder_contents(deps: GalleryDependencies, scope, folder_id, body, snapshots):
    cleanup_needed = False
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        kind, project_id = folder_support.folder_scope(s, scope)
        folder = deps.folder_by_id(s, kind, project_id, folder_id)
        folders = deps.scoped_folders(s, kind, project_id)
        members = set(folder.body.get('item_ids', []))
        shared = members & {item_id for other in folders if other.id != folder.id for item_id in other.body.get('item_ids', [])}
        deleting, retaining = set(body.delete_item_ids), set(body.retain_item_ids)
        if (set(body.expected_members) != members or set(body.expected_shared) != shared
                or deleting & retaining or deleting | retaining != members):
            raise HTTPException(409, 'The folder contents changed. Review your choices again.')
        items = [get(s, item_id, 'project' if kind == 'character_folder' else 'asset') for item_id in deleting]
        if kind == 'character_folder':
            for item in items:
                linked_support.require_no_linked_dependents(s, item.id)
                if any(run.body.get('status') in ACTIVE or run.body.get('worker_in_flight') for run in records(s, 'run', item.id)):
                    raise HTTPException(409, 'Cancel or finish active runs before moving this project to trash.')
            failures = recovery_snapshot.stage_for_trash(
                s, sorted(deleting), data_dir=deps.data_dir, created=snapshots)
            if failures:
                raise HTTPException(409, 'Recovery snapshots could not be created. Review these characters in bulk trash.')
            for item in items:
                item.body = {**item.body, 'trashed_at': datetime.now(timezone.utc).isoformat()}
        else:
            deps.delete_gallery_assets(s, project_id, items)
            cleanup_needed = bool(items)
        for other in folders:
            if other.id != folder.id and deleting:
                other.body = {**other.body, 'item_ids': [item_id for item_id in other.body.get('item_ids', []) if item_id not in deleting]}
        s.delete(folder)
    if cleanup_needed:
        try:
            deps.cleanup_deleted_folder_assets()
        except Exception:
            logging.getLogger(__name__).exception('Could not clean up deleted folder images')
    return {'ok': True}


