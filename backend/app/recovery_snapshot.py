"""Capture isolated, versioned data for recovering linked characters.

Capture is transaction-scoped: the caller owns the database transaction and
must remove directories appended to created if that transaction fails.
"""
from copy import deepcopy
from datetime import datetime, timezone
import hashlib
import json
import logging
import re
from pathlib import Path
import shutil
from uuid import uuid4

from .db import Record, records
from .linked_persistence import REFERENCE_ROLES, LinkedConflict, _read_chain, _state, resolve_chain
from .reference_links import LINK
from .service import ACTIVE


class RecoverySnapshotError(ValueError):
    """The character cannot be captured as a complete recovery snapshot."""


def _manifest_digest(manifest):
    payload = {key: value for key, value in manifest.items() if key != 'manifest_sha256'}
    return hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(',', ':'),
                                     ensure_ascii=False).encode()).hexdigest()


def _record_data(row):
    return {'id': row.id, 'kind': row.kind, 'project_id': row.project_id,
            'created': row.created.isoformat(), 'body': deepcopy(row.body)}


def _safe_asset(asset_dir, value):
    if not isinstance(value, str) or not value:
        raise RecoverySnapshotError('A required image has an invalid path.')
    source = asset_dir / value
    if source.resolve().parent != asset_dir.resolve() or not source.is_file():
        raise RecoverySnapshotError(f'A required image file is missing or unavailable: {value}')
    return source


def capture(s, project_id, *, data_dir, created):
    """Stage an independent full snapshot before the caller changes the family.

    The returned manifest contains no absolute filesystem paths. The caller must
    persist it only within the same transaction as the corresponding trash.
    """
    project = s.get(Record, project_id, populate_existing=True)
    if not project or project.kind != 'project' or project.body.get('trashed_at'):
        raise RecoverySnapshotError('The character is unavailable.')
    try:
        if _state(project) is None:
            raise RecoverySnapshotError('The character is not linked.')
        chain = _read_chain(s, project_id)
        view = resolve_chain(s, project_id, chain)
    except LinkedConflict as exc:
        raise RecoverySnapshotError(str(exc)) from exc

    kinds = ('card', 'archived_card', 'asset', 'run', 'card_preview',
             'cleared_preview', 'history_visibility', 'gallery_folder')
    owned = {kind: records(s, kind, project_id) for kind in kinds}
    if any(run.body.get('status') in ACTIVE or run.body.get('worker_in_flight')
           for run in owned['run']):
        raise RecoverySnapshotError('Cancel or finish active runs before capturing this character.')

    asset_dir = Path(data_dir) / 'assets'
    sources = {}
    chain_records = {}
    links = {owner: records(s, LINK, owner) for owner in chain}
    source_ids = {row.body['asset_id'] for group in links.values() for row in group}
    for owner in chain:
        parent = s.get(Record, owner)
        cards = owned['card'] if owner == project_id else records(s, 'card', owner)
        assets = owned['asset'] if owner == project_id else records(s, 'asset', owner)
        archived = owned['archived_card'] if owner == project_id else records(s, 'archived_card', owner)
        references = [row for row in assets
                      if row.body.get('role') in REFERENCE_ROLES or row.id in source_ids]
        chain_records[owner] = {
            'project': _record_data(parent),
            'cards': [_record_data(row) for row in cards],
            'archived_cards': [_record_data(row) for row in archived],
            'references': [_record_data(row) for row in references],
            'reference_links': [_record_data(row) for row in links[owner]],
        }
        for reference in references:
            sources[reference.body.get('path')] = None
    for asset in owned['asset']:
        if asset.body.get('role') != 'deleted':
            sources[asset.body.get('path')] = None
    for reference in view.resolved.references.values():
        sources[reference.get('path')] = None
    external_assets = {}
    for run in owned['run']:
        if run.body.get('preview'):
            sources[run.body['preview']] = None
        for reference in run.body.get('snapshot', {}).get('references', []):
            sources[reference.get('path')] = None
            asset_id = reference.get('id')
            row = s.get(Record, asset_id) if asset_id else None
            if row and row.kind == 'asset' and row.project_id != project_id:
                external_assets[asset_id] = _record_data(row)

    # Finished images may refer to frames owned by another character.
    pending = [asset.body.get('finish', {}).get('frame_id')
               for asset in owned['asset'] if isinstance(asset.body.get('finish'), dict)]
    while pending:
        asset_id = pending.pop()
        if not asset_id or asset_id in external_assets:
            continue
        row = s.get(Record, asset_id)
        if row is None or row.kind != 'asset':
            raise RecoverySnapshotError('A referenced frame is unavailable.')
        external_assets[asset_id] = _record_data(row)
        sources[row.body.get('path')] = None

    folder_ids = [folder.id for folder in records(s, 'character_folder')
                  if project_id in folder.body.get('item_ids', [])]
    tag_ids = {tag for asset in owned['asset'] for tag in asset.body.get('image_tag_ids', [])}
    for owner in chain_records.values():
        for reference in owner['references']:
            tag_ids.update(reference['body'].get('image_tag_ids', []))
    tags = [_record_data(row) for row in records(s, 'image_tag') if row.id in tag_ids]
    checked = {}
    unavailable = []
    for path in sources:
        try:
            checked[path] = _safe_asset(asset_dir, path)
        except RecoverySnapshotError as exc:
            unavailable.append(str(exc))
        except (OSError, RuntimeError):
            unavailable.append(f'A required image file is unavailable: {path}')
    if unavailable:
        raise RecoverySnapshotError(' '.join(unavailable))

    snapshot_id = uuid4().hex
    root = Path(data_dir) / 'recovery'
    if root.is_symlink() or root.resolve().parent != Path(data_dir).resolve():
        raise RecoverySnapshotError('The recovery storage directory is invalid.')
    directory = root / snapshot_id
    copying = None
    try:
        directory.mkdir(parents=True, exist_ok=False)
        created.append(directory)
        files = {}
        for original, source in checked.items():
            copying = original
            filename = uuid4().hex
            destination = directory / filename
            digest = hashlib.sha256()
            with source.open('rb') as src, destination.open('xb') as dst:
                while chunk := src.read(1024 * 1024):
                    digest.update(chunk)
                    dst.write(chunk)
            files[original] = {'name': filename, 'sha256': digest.hexdigest(),
                               'size': destination.stat().st_size}
        (directory / '.character-forge-snapshot').write_text(snapshot_id, encoding='ascii')
    except OSError as exc:
        suffix = f' ({copying})' if copying else ''
        raise RecoverySnapshotError(f'Could not copy the files needed for recovery{suffix}.') from exc

    manifest = {'schema': 1, 'snapshot_id': snapshot_id,
            'captured_at': datetime.now(timezone.utc).isoformat(),
            'project': _record_data(project), 'chain': deepcopy(chain), 'chain_records': chain_records,
            'resolved': {'fields': deepcopy(view.resolved.fields),
                         'cards': deepcopy(view.resolved.cards),
                         'references': deepcopy(view.resolved.references)},
            'linked_version': view.version,
            'records': {kind: [_record_data(row) for row in rows] for kind, rows in owned.items()},
            'external_assets': external_assets, 'character_folder_ids': folder_ids,
            'tags': tags, 'files': files}
    manifest['manifest_sha256'] = _manifest_digest(manifest)
    return manifest




def validate_contents(manifest, project_id):
    """Check that the captured graph and owned records form a coherent snapshot."""
    from .domain import CardIn, validate_graph
    from .linked_persistence import CARD_FIELDS
    from .linked_resolution import resolve

    try:
        project = manifest['project']
        if project['id'] != project_id or project['kind'] != 'project':
            raise ValueError('project identity')
        chain = manifest['chain']
        resolved = resolve(project_id, chain)
        expected = manifest['resolved']
        if (resolved.fields != expected['fields'] or resolved.cards != expected['cards']
                or resolved.references != expected['references']):
            raise ValueError('resolved state')
        validate_graph([{**body, 'id': key} for key, body in resolved.cards.items()])
        for body in resolved.cards.values():
            CardIn.model_validate({key: body[key] for key in CARD_FIELDS if key in body})
        captured = manifest['records']
        files = manifest['files']
        seen = set()
        for kind in ('card', 'archived_card', 'asset', 'run', 'card_preview',
                     'cleared_preview', 'history_visibility', 'gallery_folder'):
            rows = captured[kind]
            if not isinstance(rows, list):
                raise ValueError('record list')
            for row in rows:
                if (row['kind'] != kind or row['project_id'] != project_id
                        or not isinstance(row['id'], str) or not row['id'] or row['id'] in seen
                        or not isinstance(row['body'], dict)):
                    raise ValueError('record identity')
                datetime.fromisoformat(row['created'])
                seen.add(row['id'])
                body = row['body']
                if kind == 'asset' and body.get('role') != 'deleted' and body.get('path') not in files:
                    raise ValueError('image file')
                if kind == 'run':
                    if body.get('status') in ACTIVE or body.get('worker_in_flight'):
                        raise ValueError('active run')
                    if body.get('preview') and body['preview'] not in files:
                        raise ValueError('run preview')
                    for ref in body.get('snapshot', {}).get('references', []):
                        if ref.get('path') not in files:
                            raise ValueError('run input')
        for reference in resolved.references.values():
            if reference.get('path') not in files:
                raise ValueError('reference file')
    except (KeyError, TypeError, ValueError, AttributeError) as exc:
        raise RecoverySnapshotError('The recovery snapshot contents are inconsistent. Repair the snapshot before recovering.') from exc
    return True


def stage_for_trash(s, project_ids, *, data_dir, created):
    """Stage snapshots for linked selections; leave other safety checks to caller."""
    failures = []
    for project_id in project_ids:
        project = s.get(Record, project_id)
        if _state(project) is None:
            continue
        staged = []
        try:
            with s.begin_nested():
                store(s, project_id, data_dir=data_dir, created=staged)
        except RecoverySnapshotError as exc:
            discard_created(staged)
            fallback = s.get(Record, 'recovery-' + project_id)
            fallback_at = None
            if fallback is not None and fallback.kind == 'recovery_snapshot' and fallback.project_id == project_id:
                try:
                    verify(fallback.body, data_dir=data_dir)
                    validate_contents(fallback.body, project_id)
                    fallback_at = fallback.body.get('captured_at')
                except RecoverySnapshotError:
                    pass
            failures.append({'id': project_id, 'name': project.body.get('name', ''),
                             'reason': str(exc), 'fallback_captured_at': fallback_at})
        else:
            created.extend(staged)
    return failures


def discard_created(created):
    for directory in created:
        shutil.rmtree(directory, ignore_errors=True)


def store(s, project_id, *, data_dir, created):
    """Replace the manifest only after a complete capture has succeeded."""
    manifest = capture(s, project_id, data_dir=data_dir, created=created)
    verify(manifest, data_dir=data_dir)
    validate_contents(manifest, project_id)
    record_id = 'recovery-' + project_id
    row = s.get(Record, record_id)
    if row is not None and (row.kind != 'recovery_snapshot' or row.project_id != project_id):
        raise RecoverySnapshotError('The recovery snapshot identity is already in use.')
    if row is None:
        row = Record(id=record_id, kind='recovery_snapshot', project_id=project_id, body=manifest)
        s.add(row)
    else:
        row.body = manifest
    s.flush()
    return manifest


def verify(manifest, *, data_dir):
    """Verify all snapshot-owned bytes without trusting stored paths."""
    if not isinstance(manifest, dict) or manifest.get('schema') != 1:
        raise RecoverySnapshotError('The recovery snapshot has an unsupported format.')
    expected_manifest = manifest.get('manifest_sha256')
    if not isinstance(expected_manifest, str) or expected_manifest != _manifest_digest(manifest):
        raise RecoverySnapshotError('The recovery snapshot manifest is damaged.')
    snapshot_id = manifest.get('snapshot_id')
    if not isinstance(snapshot_id, str) or not re.fullmatch(r'[0-9a-f]{32}', snapshot_id):
        raise RecoverySnapshotError('The recovery snapshot has an invalid identity.')
    root = Path(data_dir) / 'recovery'
    directory = root / snapshot_id
    if root.is_symlink() or directory.is_symlink() or directory.resolve().parent != root.resolve():
        raise RecoverySnapshotError('The recovery snapshot has an invalid path.')
    files = manifest.get('files')
    if not isinstance(files, dict):
        raise RecoverySnapshotError('The recovery snapshot file list is invalid.')
    for original, info in files.items():
        if (not isinstance(original, str) or not original or
                Path(original).name != original or original in ('.', '..')):
            raise RecoverySnapshotError('The recovery snapshot file list is invalid.')
        if not isinstance(info, dict):
            raise RecoverySnapshotError('The recovery snapshot file list is invalid.')
        name = info.get('name')
        expected = info.get('sha256')
        if (not isinstance(name, str) or not re.fullmatch(r'[0-9a-f]{32}', name)
                or not isinstance(expected, str) or not re.fullmatch(r'[0-9a-f]{64}', expected)
                or not isinstance(info.get('size'), int) or info['size'] < 0):
            raise RecoverySnapshotError('The recovery snapshot file list is invalid.')
        path = directory / name
        try:
            if path.is_symlink() or path.resolve().parent != directory.resolve():
                raise RecoverySnapshotError('The recovery snapshot has an invalid path.')
            digest = hashlib.sha256()
            size = 0
            with path.open('rb') as src:
                while chunk := src.read(1024 * 1024):
                    digest.update(chunk)
                    size += len(chunk)
            if digest.hexdigest() != expected or size != info['size']:
                raise RecoverySnapshotError('A recovery snapshot file is damaged.')
        except OSError as exc:
            raise RecoverySnapshotError('A recovery snapshot file is missing.') from exc
    return True



def restore_files(manifest, *, data_dir, created, originals=None):
    """Restore missing historical files without replacing any existing bytes.

    The caller holds the database write lock, commits the associated records in
    the same transaction, and removes paths appended to created on rollback.
    """
    verify(manifest, data_dir=data_dir)
    asset_dir = Path(data_dir) / 'assets'
    if asset_dir.is_symlink() or asset_dir.resolve().parent != Path(data_dir).resolve():
        raise RecoverySnapshotError('The asset storage directory is invalid.')
    if not asset_dir.is_dir():
        raise RecoverySnapshotError('The asset storage directory is unavailable.')
    snapshot_dir = Path(data_dir) / 'recovery' / manifest['snapshot_id']
    selected = set(manifest['files']) if originals is None else set(originals)
    if not selected.issubset(manifest['files']):
        raise RecoverySnapshotError('A required historical image is not in the recovery snapshot.')
    missing = []
    for original, info in manifest['files'].items():
        if original not in selected:
            continue
        target = asset_dir / original
        if target.is_symlink():
            raise RecoverySnapshotError('An existing image conflicts with the recovery snapshot. Repair it before recovering.')
        if target.exists():
            if not target.is_file():
                raise RecoverySnapshotError('An existing image conflicts with the recovery snapshot. Repair it before recovering.')
            digest = hashlib.sha256()
            try:
                with target.open('rb') as current:
                    while chunk := current.read(1024 * 1024):
                        digest.update(chunk)
            except OSError as exc:
                raise RecoverySnapshotError('An existing image cannot be checked. Repair it before recovering.') from exc
            if target.stat().st_size != info['size'] or digest.hexdigest() != info['sha256']:
                raise RecoverySnapshotError('An existing image conflicts with the recovery snapshot. Repair it before recovering.')
        else:
            missing.append((target, snapshot_dir / info['name'], info))
    try:
        for target, source, info in missing:
            digest = hashlib.sha256()
            size = 0
            with target.open('xb') as destination:
                created.append(target)
                with source.open('rb') as saved:
                    while chunk := saved.read(1024 * 1024):
                        digest.update(chunk)
                        size += len(chunk)
                        destination.write(chunk)
            if size != info['size'] or digest.hexdigest() != info['sha256']:
                raise RecoverySnapshotError('A recovery snapshot file changed during recovery.')
    except OSError as exc:
        raise RecoverySnapshotError('Could not restore a recovery image. Check storage and try again.') from exc


def cleanup_orphans(*, session_factory, data_dir):
    """Remove unreferenced snapshot directories while holding the SQLite lock."""
    root = Path(data_dir) / 'recovery'
    if not root.exists():
        return
    if root.is_symlink() or root.resolve().parent != Path(data_dir).resolve():
        raise RecoverySnapshotError('The recovery storage directory is invalid.')
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        snapshots = records(s, 'recovery_snapshot')
        try:
            for row in snapshots:
                verify(row.body, data_dir=data_dir)
        except (RecoverySnapshotError, TypeError, ValueError):
            raise RecoverySnapshotError('A recovery snapshot is invalid; cleanup was stopped.') from None
        retained = {row.body['snapshot_id'] for row in snapshots}
        for directory in root.iterdir():
            if (directory.is_dir() and not directory.is_symlink()
                    and re.fullmatch(r'[0-9a-f]{32}', directory.name)
                    and directory.name not in retained
                    and directory.resolve().parent == root.resolve()):
                marker = directory / '.character-forge-snapshot'
                try:
                    children = list(directory.iterdir())
                    owned = (not marker.is_symlink() and marker.is_file()
                             and marker.read_text(encoding='ascii') == directory.name
                             and all(not child.is_symlink() and child.is_file()
                                     and (child == marker or re.fullmatch(r'[0-9a-f]{32}', child.name))
                                     for child in children))
                except (OSError, UnicodeError):
                    owned = False
                if owned:
                    shutil.rmtree(directory)



def cleanup_after_commit(*, session_factory, data_dir):
    """Retry cleanup later if storage is unavailable or metadata needs repair."""
    try:
        cleanup_orphans(session_factory=session_factory, data_dir=data_dir)
    except Exception:
        logging.getLogger(__name__).exception('Could not clean up recovery snapshots')
