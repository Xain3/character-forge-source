"""Review and restore linked source chains under the database write lock."""
import hashlib
import json
from copy import deepcopy
from datetime import datetime
from pathlib import Path
import shutil
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import and_, or_

from .. import linked_lifecycle, linked_persistence, recovery_snapshot
from ..db import Record, records, serialize
from ..reference_links import LINK


def _shared_ids(kind, body):
    """Inputs outside project ownership used by resolution, copy and capture."""
    if kind == 'project':
        variant = body.get('variant')
        if isinstance(variant, dict) and variant.get('mode') == 'linked':
            try:
                linked_persistence._validate_state(variant)
            except linked_persistence.LinkedConflict:
                # Broken sources can still be recovered from a verified snapshot.
                return
            yield from variant.get('instruction_patches', [])
            for overrides in variant['cards']['overrides'].values():
                yield from _shared_ids('card', {key: entry['value'] for key, entry in overrides.items()})
    elif kind in ('card', 'archived_card'):
        yield body.get('workflow_id')
        if isinstance(body.get('saved_source'), dict):
            yield body['saved_source'].get('saved_card_id')
        if isinstance(body.get('preset_source'), dict):
            yield body['preset_source'].get('preset_id')
    elif kind == LINK:
        yield body.get('asset_id')
    elif kind == 'asset' and isinstance(body.get('finish'), dict):
        yield body['finish'].get('frame_id')
    elif kind == 'run' and isinstance(body.get('snapshot'), dict):
        yield from (ref.get('id') for ref in body['snapshot'].get('references', []))


def _digest(payload):
    return hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(',', ':'),
                                     ensure_ascii=False).encode()).hexdigest()


def review_version(s, selected, affected, *, folder_review=None, recovery=False, snapshot=None,
                   previous_folders=()):
    """Fingerprint the live branch and its inputs, even with a broken source chain.

    Descendants can be rewritten on detach. Ancestors supply linked content,
    not their unrelated run histories, galleries or recovery manifests.
    """
    owners = set(affected)
    pending = list(selected)
    while pending:
        project = s.get(Record, pending.pop())
        variant = project.body.get('variant') if project and project.kind == 'project' else None
        if isinstance(variant, dict) and variant.get('mode') == 'linked':
            parent = variant.get('parent_id')
            if isinstance(parent, str) and parent not in owners:
                owners.add(parent)
                pending.append(parent)

    shared_ids = set()
    tag_ids = set()
    folder_ids = set(previous_folders)
    folder_members = set(affected)
    if folder_review:
        folder_members.update(folder_review.expected_members)
        folder_ids.add(folder_review.folder_id)
    tag_names = set()
    state = {}

    def include(row):
        state[row.id] = _digest([row.kind, row.project_id, row.created.isoformat(), row.body])
        if row.kind == 'asset':
            tag_ids.update(row.body.get('image_tag_ids', []))

    rows = s.query(Record).filter(or_(
        Record.id.in_(owners),
        Record.id.in_(['recovery-' + key for key in selected]),
        and_(Record.project_id.in_(affected), Record.kind != 'recovery_snapshot'),
        and_(Record.project_id.in_(owners - set(affected)), or_(
            Record.kind.in_(('card', 'archived_card', LINK)),
            and_(Record.kind == 'asset',
                 Record.body['role'].as_string().in_(linked_persistence.REFERENCE_ROLES)),
        )),
    ))
    for row in rows.yield_per(100):
        include(row)
        shared_ids.update(key for key in _shared_ids(row.kind, row.body) if isinstance(key, str))
    if snapshot:
        for tag in snapshot.get('tags', []):
            shared_ids.add(tag['id'])
            tag_names.add(tag['body'].get('name', '').casefold())
        shared_ids.update(snapshot.get('external_assets') or {})
        for node in snapshot['chain'].values():
            shared_ids.update(patch['id'] for patch in node.get('instruction_patches', []))
        for card in snapshot['resolved']['cards'].values():
            shared_ids.update(key for key in _shared_ids('card', card) if isinstance(key, str))

    shared_ids.difference_update(state)
    if shared_ids:
        for row in s.query(Record).filter(Record.id.in_(shared_ids)):
            include(row)
    for row in records(s, 'character_folder'):
        if row.id in folder_ids or folder_members.intersection(row.body.get('item_ids', [])):
            include(row)
    if tag_ids or tag_names:
        for row in records(s, 'image_tag'):
            if row.id in tag_ids or row.body.get('name', '').casefold() in tag_names:
                include(row)
    return _digest(['recovery' if recovery else 'trash', sorted(selected),
                    folder_review.model_dump() if folder_review else None, bool(snapshot), state])


def _source_chain_summary(s, chain):
    return [{'id': row.id, 'name': row.body.get('name', ''), 'marker': row.body.get('marker'),
             'trashed': bool(row.body.get('trashed_at'))}
            for row in (s.get(Record, key) for key in chain)]


def _review(s, project_id, data_dir):
    review = _recovery_review(s, data_dir, project_id, require_chain=True)
    return {key: review[key] for key in ('version', 'source_chain', 'available_folders', 'missing_folder_ids')}


def _recovery_review(s, data_dir, project_id, *, require_chain=False):
    project = s.get(Record, project_id, populate_existing=True)
    if project is None or project.kind != 'project' or not project.body.get('trashed_at'):
        raise HTTPException(404, 'Trashed character not found.')
    chain = []
    chain_error = None
    affected = [project_id]
    try:
        linked = linked_persistence._state(project) is not None
        if require_chain and not linked:
            raise HTTPException(409, 'This character is not linked.')
        affected.extend(linked_persistence.descendants(s, project_id))
        if linked:
            with linked_persistence.include_trashed():
                chain = linked_persistence._read_chain(s, project_id)
                root = linked_persistence.resolve_chain(s, project_id, chain)
                descendants = linked_persistence.read_many(s, affected[1:])
                for view in (root, *descendants.values()):
                    for reference in view.resolved.references.values():
                        recovery_snapshot._safe_asset(Path(data_dir) / 'assets', reference.get('path'))
    except (linked_persistence.LinkedConflict, recovery_snapshot.RecoverySnapshotError,
            OSError, RuntimeError, HTTPException) as exc:
        if require_chain:
            if isinstance(exc, HTTPException):
                raise
            raise HTTPException(409, 'The source chain cannot be restored safely. Repair the linked characters or their reference files first.') from exc
        chain_error = str(exc)
        chain = []

    snapshot = s.get(Record, 'recovery-' + project_id)
    manifest = None
    snapshot_error = None
    missing_tags = []
    previous_folders = []
    if snapshot and snapshot.kind == 'recovery_snapshot' and snapshot.project_id == project_id:
        try:
            recovery_snapshot.verify(snapshot.body, data_dir=data_dir)
            recovery_snapshot.validate_contents(snapshot.body, project_id)
            tag_rows = records(s, 'image_tag')
            current_ids = {row.id for row in tag_rows}
            by_name = {row.body.get('name', '').casefold(): row for row in tag_rows}
            for tag in snapshot.body.get('tags', []):
                if tag['id'] not in current_ids:
                    match = by_name.get(tag['body'].get('name', '').casefold())
                    missing_tags.append({'id': tag['id'], 'name': tag['body'].get('name', ''),
                                         'matching_tag': None if match is None else
                                         {'id': match.id, 'name': match.body.get('name', '')}})
            previous_folders = snapshot.body.get('character_folder_ids', [])
            if not isinstance(previous_folders, list) or not all(isinstance(item, str) for item in previous_folders):
                previous_folders = []
            manifest = snapshot.body
        except (recovery_snapshot.RecoverySnapshotError, TypeError, ValueError, KeyError) as exc:
            snapshot_error = str(exc)
    folder_by_id = {row.id: row for row in records(s, 'character_folder')}
    available = [folder_by_id[key] for key in previous_folders if key in folder_by_id]
    missing = [key for key in previous_folders if key not in folder_by_id]
    version = review_version(s, [project_id], affected, recovery=True, snapshot=manifest,
                             previous_folders=previous_folders)
    return {'version': version,
            'character': {'id': project_id, 'name': project.body.get('name', ''),
                          'marker': project.body.get('marker')},
            'source_chain': _source_chain_summary(s, chain),
            'source_chain_available': bool(chain) and chain_error is None,
            'source_chain_error': chain_error,
            'snapshot_available': manifest is not None, 'snapshot_error': snapshot_error,
            'snapshot_captured_at': manifest.get('captured_at') if manifest else None,
            'missing_tags': missing_tags,
            'available_folders': [{'id': folder.id, 'name': folder.body.get('name', '')}
                                  for folder in available],
            'missing_folder_ids': missing}


def preview_source_chain(session_factory, data_dir, project_id):
    with session_factory() as s:
        s.connection().exec_driver_sql('BEGIN')
        return _review(s, project_id, data_dir)


def preview_recovery(session_factory, data_dir, project_id):
    """Return the available recovery choices without requiring a healthy source chain."""
    with session_factory() as s:
        s.connection().exec_driver_sql('BEGIN')
        review = _recovery_review(s, data_dir, project_id)
        review.pop('missing_folder_ids')
        return review


def restore_from_snapshot(session_factory, data_dir, project_id, body):
    """Rebuild a linked character independently from its trash-time snapshot."""
    if not body.confirmed:
        raise HTTPException(400, 'Confirm the reviewed restoration.')
    created_files = []
    try:
        with session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            review = _recovery_review(s, data_dir, project_id)
            if review['version'] != body.expected_version:
                raise HTTPException(409, 'Characters or tags changed. Review restoration again.')
            if not review['snapshot_available']:
                raise HTTPException(409, 'No usable recovery snapshot is available.')
            selected_folders = set(body.folder_ids)
            available_folders = {item['id'] for item in review['available_folders']}
            if len(selected_folders) != len(body.folder_ids) or not selected_folders.issubset(available_folders):
                raise HTTPException(409, 'Choose available previous folders and review restoration again.')
            missing = {item['id']: item for item in review['missing_tags']}
            if set(body.tag_choices) != set(missing):
                raise HTTPException(409, 'Choose what to do with every missing image tag.')
            snapshot = s.get(Record, 'recovery-' + project_id).body
            choices = {}
            tag_rows = {row.id: row for row in records(s, 'image_tag')}
            captured_tags = {row['id']: row for row in snapshot.get('tags', [])}
            for tag_id, action in body.tag_choices.items():
                if action == 'restore':
                    choices[tag_id] = tag_id
                elif action == 'skip':
                    choices[tag_id] = None
                elif action.startswith('map:'):
                    target_id = action[4:]
                    target = tag_rows.get(target_id)
                    if not target or target.body.get('name', '').casefold() != missing[tag_id]['name'].casefold():
                        raise HTTPException(409, 'A selected matching image tag is no longer available.')
                    choices[tag_id] = target_id
                else:
                    raise HTTPException(400, 'Choose restore, merge, or skip for each missing image tag.')
            for tag_id, target_id in choices.items():
                if target_id == tag_id:
                    row_data = captured_tags[tag_id]
                    s.add(Record(id=tag_id, kind='image_tag', project_id=None,
                                 body=deepcopy(row_data['body']), created=datetime.fromisoformat(row_data['created'])))
            recovery_snapshot.restore_files(snapshot, data_dir=data_dir, created=created_files)
            _materialize_snapshot(s, snapshot, project_id, data_dir, created_files, choices)
            for folder_id in selected_folders:
                folder = s.get(Record, folder_id)
                members = folder.body.get('item_ids', [])
                if project_id not in members:
                    folder.body = {**folder.body, 'item_ids': [*members, project_id]}
            project = s.get(Record, project_id)
            return serialize(project)
    except Exception as exc:
        for path in created_files:
            path.unlink(missing_ok=True)
        if isinstance(exc, linked_persistence.LinkedConflict):
            raise HTTPException(409, 'Linked descendants cannot be preserved. Repair them before restoring.') from exc
        if isinstance(exc, recovery_snapshot.RecoverySnapshotError):
            raise HTTPException(409, str(exc)) from exc
        raise


def _materialize_snapshot(s, manifest, project_id, data_dir, created_files, tag_choices):
    """Temporarily replay captured ancestors so the normal detach code does the identity remapping."""
    current_marker = s.get(Record, project_id).body.get('marker')
    saved = {}
    chain_records = manifest['chain_records']
    local_links = {item['id'] for item in chain_records[project_id].get('reference_links', [])}
    ordered_assets = {item['id'] for item in chain_records[project_id]['references']
                      if 'detached_position' in item['body']}
    try:
        for owner, data in chain_records.items():
            for kind, field in (('project', 'project'), ('card', 'cards'),
                                ('archived_card', 'archived_cards'), ('asset', 'references'),
                                ('reference_link', 'reference_links')):
                incoming = {item['id']: item for item in ([data[field]] if field == 'project' else data.get(field, []))}
                existing = ({owner: s.get(Record, owner)} if kind == 'project' and s.get(Record, owner)
                            else {} if kind == 'project' else
                            {row.id: row for row in records(s, kind, owner)})
                for record_id in set(existing) | set(incoming):
                    row = existing.get(record_id)
                    saved[(kind, record_id)] = None if row is None else (row.project_id, row.created, deepcopy(row.body))
                    item = incoming.get(record_id)
                    if item is None:
                        if row is not None:
                            s.delete(row)
                    elif row is None:
                        s.add(Record(id=item['id'], kind=kind, project_id=owner,
                                     created=datetime.fromisoformat(item['created']), body=deepcopy(item['body'])))
                    else:
                        row.project_id = owner
                        row.body = deepcopy(item['body'])
            s.flush()
        with linked_persistence.include_trashed():
            version = linked_persistence.read(s, project_id).version
            detached = linked_lifecycle.detach_in_transaction(
                s, project_id, version, data_dir=data_dir, copied=created_files)
        # Restore source records exactly as they were before replaying the snapshot.
        for (kind, record_id), old in saved.items():
            if record_id == project_id or record_id in local_links or record_id in ordered_assets:
                continue
            row = s.get(Record, record_id)
            if old is None:
                if row is not None:
                    s.delete(row)
            elif row is None:
                project_id_old, created, body = old
                s.add(Record(id=record_id, kind=kind, project_id=project_id_old, created=created, body=body))
            else:
                row.project_id, row.created, row.body = old
        s.flush()
    except Exception:
        # The outer transaction rolls back; restoring in-memory rows still lets its caller unwind cleanly.
        raise
    # Detach used the historical state. Restore time-specific records and preserve its materialized references.
    project = s.get(Record, project_id)
    snapshot_project = manifest['project']
    project_body = deepcopy(snapshot_project['body'])
    project_body.pop('trashed_at', None)
    if current_marker is not None:
        project_body['marker'] = current_marker
    parent = project_body.get('variant', {}).get('parent_id')
    project_body['variant'] = {'mode': 'independent', 'parent_id': parent}
    project_body.update(manifest['resolved']['fields'])
    project.body = project_body
    local_after_detach = {row.id: row for row in records(s, 'asset', project_id)}
    for data in manifest['records']['asset']:
        body = _map_tag_ids(deepcopy(data['body']), tag_choices)
        # Captured references can still target an ancestor's card origin.
        if body.get('role') in linked_persistence.REFERENCE_ROLES:
            body = linked_lifecycle.remap_card_target(body, detached['cards'])
        row = local_after_detach.get(data['id'])
        materialized_order = (row is not None and data['id'] in ordered_assets
                              and 'detached_position' not in row.body)
        if row is None:
            row = Record(id=data['id'], kind='asset', project_id=project_id)
            s.add(row)
        if materialized_order:
            body.pop('detached_position')
        else:
            row.created = datetime.fromisoformat(data['created'])
        row.body = body
    for kind, values in manifest['records'].items():
        if kind in ('asset', 'card', 'archived_card'):
            continue
        for row in records(s, kind, project_id):
            s.delete(row)
        for data in values:
            s.add(Record(id=data['id'], kind=kind, project_id=project_id,
                         created=datetime.fromisoformat(data['created']), body=deepcopy(data['body'])))
    # Local card bodies from the snapshot preserve hidden/archived edits; the detacher supplied inherited cards.
    for kind in ('card', 'archived_card'):
        for data in manifest['records'][kind]:
            card_body = linked_lifecycle.remap_card_target(
                deepcopy(data['body']), detached['cards'], field='parent_id')
            row = s.get(Record, data['id'])
            if row is None:
                row = Record(id=data['id'], kind=kind, created=datetime.fromisoformat(data['created']))
                s.add(row)
            row.body = card_body
            row.project_id = project_id
    # Finished images can depend on a frame owned by an ancestor. Restore a
    # private copy so the recovered character no longer depends on that record.
    owned_assets = {item['id'] for item in manifest['records']['asset']}
    frame_ids = {asset['body'].get('finish', {}).get('frame_id')
                 for asset in manifest['records']['asset']
                 if isinstance(asset['body'].get('finish'), dict)}
    frame_map = {}
    asset_dir = Path(data_dir) / 'assets'
    for frame_id in frame_ids - owned_assets:
        frame = manifest.get('external_assets', {}).get(frame_id)
        if not frame:
            continue
        source_path = frame['body'].get('path')
        source = recovery_snapshot._safe_asset(asset_dir, source_path)
        destination = asset_dir / ('project-copy-' + uuid4().hex + source.suffix)
        try:
            with source.open('rb') as src, destination.open('xb') as dst:
                created_files.append(destination)
                shutil.copyfileobj(src, dst)
        except OSError as exc:
            raise recovery_snapshot.RecoverySnapshotError('Could not restore a saved frame image.') from exc
        local_id = uuid4().hex
        body = _map_tag_ids({**deepcopy(frame['body']), 'path': destination.name, 'role': 'archived'},
                            tag_choices)
        s.add(Record(id=local_id, kind='asset', project_id=project_id, body=body,
                     created=datetime.fromisoformat(frame['created'])))
        frame_map[frame_id] = local_id
    for asset in records(s, 'asset', project_id):
        body = _map_tag_ids(asset.body, tag_choices)
        finish = body.get('finish')
        if isinstance(finish, dict) and finish.get('frame_id') in frame_map:
            body = {**body, 'finish': {**finish, 'frame_id': frame_map[finish['frame_id']]}}
        asset.body = body
    s.flush()
    with linked_persistence.include_trashed():
        linked_persistence.read_many(s, [project_id, *linked_persistence.descendants(s, project_id)])


def _map_tag_ids(body, choices):
    if not isinstance(body, dict) or not isinstance(body.get('image_tag_ids'), list):
        return body
    result = []
    for tag_id in body['image_tag_ids']:
        mapped = choices.get(tag_id, tag_id)
        if mapped is not None and mapped not in result:
            result.append(mapped)
    body['image_tag_ids'] = result
    return body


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
                linked_persistence.read_many(s, [project_id, *linked_persistence.descendants(s, project_id)])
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
                linked_persistence.read_many(s, [project_id, *linked_persistence.descendants(s, project_id)])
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
