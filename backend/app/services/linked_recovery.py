"""Review and restore linked source chains under the database write lock."""
import hashlib
import json
from pathlib import Path

from fastapi import HTTPException

from .. import linked_lifecycle, linked_persistence, recovery_snapshot
from ..db import Record, records, serialize


def _review(s, project_id, data_dir):
    project = s.get(Record, project_id, populate_existing=True)
    if project is None or project.kind != 'project' or not project.body.get('trashed_at'):
        raise HTTPException(404, 'Trashed character not found.')
    try:
        if linked_persistence._state(project) is None:
            raise HTTPException(409, 'This character is not linked.')
        with linked_persistence.include_trashed():
            chain = linked_persistence._read_chain(s, project_id)
            affected = [project_id, *linked_persistence.descendants(s, project_id)]
            for owner in affected:
                view = linked_persistence.read(s, owner)
                for reference in view.resolved.references.values():
                    recovery_snapshot._safe_asset(Path(data_dir) / 'assets', reference.get('path'))
    except (linked_persistence.LinkedConflict, recovery_snapshot.RecoverySnapshotError, OSError, RuntimeError) as exc:
        raise HTTPException(409, 'The source chain cannot be restored safely. Repair the linked characters or their reference files first.') from exc

    snapshot = s.get(Record, 'recovery-' + project_id)
    previous_folders = []
    if snapshot and snapshot.kind == 'recovery_snapshot' and snapshot.project_id == project_id:
        try:
            recovery_snapshot.verify(snapshot.body, data_dir=data_dir)
            recovery_snapshot.validate_contents(snapshot.body, project_id)
            previous_folders = snapshot.body.get('character_folder_ids', [])
            if not isinstance(previous_folders, list) or not all(isinstance(item, str) for item in previous_folders):
                previous_folders = []
        except recovery_snapshot.RecoverySnapshotError:
            pass
    folder_by_id = {row.id: row for row in records(s, 'character_folder')}
    available = [folder_by_id[key] for key in previous_folders if key in folder_by_id]
    missing = [key for key in previous_folders if key not in folder_by_id]
    state = [[row.kind, row.id, row.project_id, row.created.isoformat(), row.body]
             for row in s.query(Record).order_by(Record.kind, Record.id).all()]
    version = hashlib.sha256(json.dumps([project_id, state], sort_keys=True, separators=(',', ':'),
                                        ensure_ascii=False).encode()).hexdigest()
    return {'version': version,
            'source_chain': [{'id': key, 'name': s.get(Record, key).body.get('name', ''),
                              'trashed': bool(s.get(Record, key).body.get('trashed_at'))}
                             for key in chain],
            'available_folders': [{'id': folder.id, 'name': folder.body.get('name', '')}
                                  for folder in available],
            'missing_folder_ids': missing}


def preview_source_chain(session_factory, data_dir, project_id):
    with session_factory() as s:
        s.connection().exec_driver_sql('BEGIN')
        return _review(s, project_id, data_dir)


def restore_source_chain(session_factory, data_dir, project_id, body):
    if not body.confirmed:
        raise HTTPException(400, 'Confirm the reviewed restoration.')
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        review = _review(s, project_id, data_dir)
        if review['version'] != body.expected_version:
            raise HTTPException(409, 'Characters or folders changed. Review restoration again.')
        selected = set(body.folder_ids)
        if len(selected) != len(body.folder_ids) or not selected.issubset(
                {folder['id'] for folder in review['available_folders']}):
            raise HTTPException(409, 'Choose available previous folders and review restoration again.')
        for item in reversed(review['source_chain']):
            row = s.get(Record, item['id'])
            row.body = {key: value for key, value in row.body.items() if key != 'trashed_at'}
        for folder_id in selected:
            folder = s.get(Record, folder_id)
            members = folder.body.get('item_ids', [])
            if project_id not in members:
                folder.body = {**folder.body, 'item_ids': [*members, project_id]}
        s.flush()
        try:
            with linked_persistence.include_trashed():
                for owner in [project_id, *linked_persistence.descendants(s, project_id)]:
                    linked_persistence.read(s, owner)
        except linked_persistence.LinkedConflict as exc:
            raise HTTPException(409, 'Linked descendants cannot be preserved. Repair them before restoring.') from exc
        return serialize(s.get(Record, project_id))



def restore_from_current_source(session_factory, data_dir, project_id, body):
    """Independently recover from current source only after an explicit warning."""
    if not body.confirmed or not body.accept_current_source:
        raise HTTPException(400, 'Confirm recovery using current source values.')
    copied = []
    try:
        with session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            review = _review(s, project_id, data_dir)
            if review['version'] != body.expected_version:
                raise HTTPException(409, 'Characters or folders changed. Review restoration again.')
            selected = set(body.folder_ids)
            if len(selected) != len(body.folder_ids) or not selected.issubset(
                    {folder['id'] for folder in review['available_folders']}):
                raise HTTPException(409, 'Choose available previous folders and review restoration again.')
            snapshot = s.get(Record, 'recovery-' + project_id)
            if snapshot and snapshot.kind == 'recovery_snapshot' and snapshot.project_id == project_id:
                try:
                    recovery_snapshot.verify(snapshot.body, data_dir=data_dir)
                    recovery_snapshot.validate_contents(snapshot.body, project_id)
                except recovery_snapshot.RecoverySnapshotError:
                    pass
                else:
                    raise HTTPException(409, 'A recovery snapshot is available. Use it to restore this character.')
            with linked_persistence.include_trashed():
                version = linked_persistence.read(s, project_id).version
                linked_lifecycle.detach_in_transaction(s, project_id, version, data_dir=data_dir, copied=copied)
                project = s.get(Record, project_id)
                project.body = {key: value for key, value in project.body.items() if key != 'trashed_at'}
                s.flush()
                for owner in [project_id, *linked_persistence.descendants(s, project_id)]:
                    linked_persistence.read(s, owner)
            for folder_id in selected:
                folder = s.get(Record, folder_id)
                members = folder.body.get('item_ids', [])
                if project_id not in members:
                    folder.body = {**folder.body, 'item_ids': [*members, project_id]}
            return serialize(project)
    except Exception as exc:
        for path in copied:
            path.unlink(missing_ok=True)
        if isinstance(exc, linked_persistence.LinkedConflict):
            raise HTTPException(409, 'Linked descendants cannot be preserved. Repair them before restoring.') from exc
        raise
