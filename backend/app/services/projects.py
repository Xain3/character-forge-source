"""Project lifecycle, duplication, and cover selection operations."""
import hashlib
import json
import re
import shutil
from collections import defaultdict
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException

from ..reference_links import LINK, with_links
from .. import saved_cards as library, linked_lifecycle, linked_persistence, recovery_snapshot
from ..db import Record, records, serialize
from ..domain import validate_graph
from ..character_markers import new_marker
from ..service import ACTIVE, get
from . import template_support

COVER_ASSET_ROLES = linked_persistence.REFERENCE_ROLES | {'output', 'finished'}

def cover_asset_available(data_dir, asset):
    return asset.body.get('role') in COVER_ASSET_ROLES and (data_dir / 'assets' / asset.body.get('path', '')).is_file()


def available_cover_assets(data_dir, assets):
    return [a for a in assets if cover_asset_available(data_dir, a)]


def character_cover(data_dir, project, assets):
    selected_id = project.body.get('cover_asset_id')
    if selected_id:
        selected = next((a for a in assets if a.id == selected_id), None)
        if selected and cover_asset_available(data_dir, selected):
            return selected.id
    for asset in sorted((a for a in assets if a.body.get('role') == 'character'), key=lambda a: (a.created, a.id)):
        if cover_asset_available(data_dir, asset):
            return asset.id
    for asset in sorted((a for a in assets if a.body.get('role') == 'output'), key=lambda a: (a.created, a.id), reverse=True):
        if cover_asset_available(data_dir, asset):
            return asset.id
    return None


def cleanup_incomplete_project_copies(data_dir, session_factory):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        referenced = {asset.body.get('path') for asset in records(s, 'asset')}
        for run in records(s, 'run'):
            referenced.update(ref.get('path') for ref in (run.body.get('snapshot') or {}).get('references', []))
            referenced.add(run.body.get('preview'))
        for path in (data_dir / 'assets').iterdir():
            if (path.is_file() or path.is_symlink()) and re.fullmatch(r'project-copy-[0-9a-f]{32}(?:\.[a-zA-Z0-9]+)?', path.name) and path.name not in referenced:
                path.unlink(missing_ok=True)


def projects(session_factory, data_dir, mark_edited):
    with session_factory() as s:
        sources = {row.id: row for row in records(s, 'saved_card')}
        cards = defaultdict(list)
        assets = defaultdict(list)
        for card in records(s, 'card'):
            cards[card.project_id].append(card.body)
        for asset in records(s, 'asset'):
            assets[asset.project_id].append(asset)
        all_projects = records(s, 'project')
        linked_children = {}
        for item in all_projects:
            variant = item.body.get('variant')
            if isinstance(variant, dict) and variant.get('mode') == 'linked':
                parent = variant.get('parent_id')
                linked_children[parent] = linked_children.get(parent, 0) + 1
        result = []
        for p in all_projects:
            if p.body.get('trashed_at'): continue
            data = {**serialize(p), 'cover_asset_id': character_cover(data_dir, p, assets[p.id]),
                    'saved_card_changes': library.changed_count(cards[p.id], sources)}
            if linked_children.get(p.id): data['linked_children'] = linked_children[p.id]
            variant = p.body.get('variant')
            if isinstance(variant, dict) and variant.get('mode') == 'linked':
                has_overrides = bool(variant.get('fields') or variant.get('cards', {}).get('overrides') or
                                     variant.get('references', {}).get('overrides') or
                                     variant.get('cards', {}).get('hidden') or variant.get('references', {}).get('hidden'))
                data['variant'] = {**variant, 'has_overrides': has_overrides}
            result.append(data)
        return result


def trashed_projects(session_factory, data_dir, mark_edited):
    with session_factory() as s: return [serialize(p) for p in records(s, 'project') if p.body.get('trashed_at')]


def create_project(session_factory, data_dir, mark_edited, body):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r = Record(kind='project', body={**body.model_dump(exclude_none=True), 'marker': new_marker(s)})
        s.add(r)
        s.flush()
        if body.template_id is not None:
            s.add_all(template_support.project_cards(s, r.id, body.template_id, existing=[], prompt_values=body.prompt_values))
        mark_edited(s, r.id)
        return serialize(r)


def edit_project(session_factory, data_dir, mark_edited, id: str, body):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r = get(s,id,'project')
        if linked_persistence._state(r) is not None:
            raise HTTPException(409, 'Use linked field controls to edit this character.')
        changes = {'instructions': body.instructions, **body.model_dump(exclude_unset=True)}
        if any(r.body.get(k) != v for k, v in changes.items()):
            r.body = {**r.body, **changes}
            mark_edited(s, id)
        return serialize(r)


def rename_project(session_factory, data_dir, mark_edited, id: str, body):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r = get(s, id, 'project')
        changes = body.model_dump(exclude_unset=True)
        if any(r.body.get(k) != v for k, v in changes.items()):
            r.body = {**r.body, **changes}
            mark_edited(s, id)
        return serialize(r)


def edit_project_instructions(session_factory, data_dir, mark_edited, id: str, body):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        if linked_persistence._state(project) is not None:
            raise HTTPException(409, 'Use linked field controls to edit this character.')
        changes = body.model_dump(exclude_unset=True)
        if any(project.body.get(k, '') != v for k, v in changes.items()):
            project.body = {**project.body, **changes}
            mark_edited(s, id)
        return serialize(project)


def duplicate_project(session_factory, data_dir, mark_edited, id: str, body):
    copied = []
    try:
        with session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            source = get(s, id, 'project')
            resolved = None
            if source.body.get('variant', {}).get('mode') == 'linked':
                try:
                    resolved = linked_persistence.read(s, id).resolved
                except linked_persistence.LinkedConflict as exc:
                    raise HTTPException(409, str(exc)) from exc
            project_body = deepcopy(source.body)
            project_body['marker'] = new_marker(s)
            if resolved is not None:
                project_body.update(resolved.fields)
            project_body.pop('trashed_at', None)
            project_body.pop('last_edited_at', None)
            project_body.pop('last_opened_at', None)
            project_body.pop('cover_asset_id', None)
            project_body.pop('variant', None)
            project_body.update(name=body.name, display_name=body.display_name)
            project = Record(id=uuid4().hex, kind='project', body=project_body)
            s.add(project)
            if resolved is None:
                cards = records(s, 'card', id)
            else:
                from types import SimpleNamespace
                cards = [SimpleNamespace(id=key, body=value, created=s.get(Record, key).created)
                         for key, value in resolved.cards.items()]
            validate_graph([serialize(card) for card in cards])
            ids = {card.id: uuid4().hex for card in cards}
            for card in cards:
                data = deepcopy(card.body)
                if data.get('parent_id'): data['parent_id'] = ids[data['parent_id']]
                s.add(Record(id=ids[card.id], kind='card', project_id=project.id, body=data))
            if body.include_references:
                assets = (with_links(s, id) if resolved is None else
                          [Record(id=key, body=value) for key, value in resolved.references.items()])
                reference_scopes = linked_persistence.reference_card_origins(resolved) if resolved is not None else {}
                copied_ids = {}
                for asset in assets:
                    if asset.body.get('role') not in linked_persistence.REFERENCE_ROLES: continue
                    card_id = reference_scopes.get(asset.id, asset.body.get('card_id'))
                    if card_id is not None and (not isinstance(card_id, str) or card_id not in ids):
                        continue
                    aid = uuid4().hex
                    copied_ids[asset.id] = aid
                    source = asset.body.get('asset_id')
                    if source in copied_ids:
                        s.add(Record(id=aid, kind=LINK, project_id=project.id, body={
                            'asset_id': copied_ids[source], 'role': asset.body['role'], 'card_id': ids.get(card_id),
                        }))
                        continue
                    path = 'project-copy-' + aid + Path(asset.body['path']).suffix
                    destination = data_dir / 'assets' / path
                    try:
                        src = (data_dir / 'assets' / asset.body['path']).open('rb')
                    except FileNotFoundError:
                        raise HTTPException(400, 'A reference or frame file is missing. Restore or detach it before duplicating.')
                    with src, destination.open('xb') as dst:
                        copied.append(destination)
                        shutil.copyfileobj(src, dst)
                    data = {**deepcopy(asset.body), 'path': path}
                    if card_id is not None:
                        data['card_id'] = ids[card_id]
                    data.pop('origin_asset_id', None)
                    data.pop('asset_id', None)
                    s.add(Record(id=aid, kind='asset', project_id=project.id, body=data))
            s.flush()
            mark_edited(s, project.id)
            result = serialize(project)
        return result
    except Exception:
        for path in copied: path.unlink(missing_ok=True)
        raise


def _bulk_trash_preview(s, project_ids, folder_review=None, data_dir=None):
    """Review linked boundaries and fingerprint every record used by the review."""
    if not project_ids or len(set(project_ids)) != len(project_ids):
        raise HTTPException(422, 'Select distinct characters.')
    if folder_review is not None:
        folder = s.get(Record, folder_review.folder_id)
        if folder is None or folder.kind != 'character_folder':
            raise HTTPException(409, 'The folder is unavailable. Review it again.')
        folders = records(s, 'character_folder')
        members = set(folder.body.get('item_ids', []))
        shared = members & {item_id for other in folders if other.id != folder.id
                            for item_id in other.body.get('item_ids', [])}
        deleting, retaining = set(folder_review.delete_item_ids), set(folder_review.retain_item_ids)
        if (set(folder_review.expected_members) != members or set(folder_review.expected_shared) != shared
                or deleting & retaining or deleting | retaining != members or deleting != set(project_ids)):
            raise HTTPException(409, 'The folder contents changed. Review your choices again.')
    projects = {row.id: row for row in records(s, 'project')}
    selected = set(project_ids)
    if any(key not in projects or projects[key].body.get('trashed_at') for key in selected):
        raise HTTPException(409, 'A selected character is unavailable. Review your selection again.')

    try:
        affected = set(selected)
        for key in selected:
            affected.update(linked_persistence.descendants(s, key))
        # Validate all selected chains, including independent roots.
        for key in selected:
            linked_persistence.read(s, key)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

    boundary = []
    blockers = []
    for key in sorted(affected):
        project = projects[key]
        state = linked_persistence._state(project)
        if (state is not None and state['parent_id'] in selected and key not in selected
                and not project.body.get('trashed_at')):
            boundary.append({'id': key, 'name': project.body.get('name', ''),
                             'parent_id': state['parent_id'],
                             'descendants': sorted(linked_persistence.descendants(s, key)),
                             'trashed': bool(project.body.get('trashed_at'))})
        try:
            if project.body.get('trashed_at'):
                with linked_persistence.include_trashed():
                    view = linked_persistence.read(s, key)
            else:
                view = linked_persistence.read(s, key)
            for item in boundary:
                if item['id'] == key:
                    item['card_count'] = len(view.resolved.cards)
                    item['reference_count'] = len(view.resolved.references)
                    if data_dir is not None:
                        asset_dir = Path(data_dir) / 'assets'
                        for reference in view.resolved.references.values():
                            path = reference.get('path')
                            if (not isinstance(path, str) or not path or
                                    (asset_dir / path).resolve().parent != asset_dir.resolve() or
                                    not (asset_dir / path).is_file()):
                                blockers.append({'id': key, 'name': project.body.get('name', ''),
                                                 'reason': 'missing_reference'})
                                break
        except linked_persistence.LinkedConflict as exc:
            blockers.append({'id': key, 'name': project.body.get('name', ''),
                             'reason': str(exc)})
        if key in selected and any(run.body.get('status') in ACTIVE or run.body.get('worker_in_flight')
                                   for run in records(s, 'run', key)):
            blockers.append({'id': key, 'name': project.body.get('name', ''), 'reason': 'active_run'})

    # Include folders and the full linked state in the review token. This is
    # intentionally conservative: unrelated edits can require a fresh review.
    snapshot = [[row.kind, row.id, row.project_id, row.created.isoformat(), row.body]
                for row in s.query(Record).order_by(Record.kind, Record.id).all()]
    version = hashlib.sha256(json.dumps([sorted(project_ids), folder_review.model_dump() if folder_review else None, snapshot], sort_keys=True, separators=(',', ':'),
                                        ensure_ascii=False).encode()).hexdigest()
    return {'selected': [{'id': key, 'name': projects[key].body.get('name', ''),
                          'marker': projects[key].body.get('marker')}
                         for key in project_ids],
            'affected': [{'id': key, 'name': projects[key].body.get('name', ''),
                          'marker': projects[key].body.get('marker'),
                          'trashed': bool(projects[key].body.get('trashed_at'))}
                         for key in sorted(affected)],
            'boundary': boundary, 'blockers': blockers,
            'requires_review': any(linked_persistence._state(projects[key]) is not None
                                   for key in affected),
            'version': version}


def preview_bulk_trash(session_factory, project_ids, folder_review=None, data_dir=None):
    with session_factory() as s:
        s.connection().exec_driver_sql('BEGIN')
        return _bulk_trash_preview(s, project_ids, folder_review, data_dir)


def apply_bulk_trash(session_factory, data_dir, body):
    """Apply a reviewed selection and boundary detachments in one transaction."""
    if not body.confirmed:
        raise HTTPException(400, 'Confirm the reviewed character trash operation.')
    copied = []
    snapshots = []
    try:
        with session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            preview = _bulk_trash_preview(s, body.project_ids, body.folder_review, data_dir)
            if preview['version'] != body.expected_version:
                raise HTTPException(409, 'Characters or dependencies changed. Review them again.')
            if preview['blockers']:
                raise HTTPException(409, 'Resolve the reviewed blockers before moving characters to trash.')
            boundary = {item['id'] for item in preview['boundary']}
            if len(body.detach_ids) != len(boundary) or set(body.detach_ids) != boundary:
                raise HTTPException(409, 'Confirm detachment for every surviving linked branch.')
            failures = recovery_snapshot.stage_for_trash(s, body.project_ids, data_dir=data_dir, created=snapshots)
            if failures:
                token = hashlib.sha256(json.dumps([preview['version'], failures], sort_keys=True,
                                                  separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()
                if body.snapshot_failure_token != token:
                    raise HTTPException(409, {'code': 'recovery_snapshot_failed',
                                              'failures': failures, 'token': token})
            with linked_persistence.include_trashed():
                for child in sorted(boundary):
                    version = linked_persistence.read(s, child).version
                    linked_lifecycle.detach_in_transaction(s, child, version, data_dir=data_dir, copied=copied)
            trashed_at = datetime.now(timezone.utc).isoformat()
            for project_id in body.project_ids:
                project = s.get(Record, project_id)
                project.body = {**project.body, 'trashed_at': trashed_at}
            selected = set(body.project_ids)
            for folder in records(s, 'character_folder'):
                members = folder.body.get('item_ids', [])
                if selected.intersection(members):
                    folder.body = {**folder.body, 'item_ids': [key for key in members if key not in selected]}
            if body.folder_review is not None:
                s.delete(s.get(Record, body.folder_review.folder_id))
        if snapshots:
            recovery_snapshot.cleanup_after_commit(session_factory=session_factory, data_dir=data_dir)
        return {'ok': True}
    except Exception as exc:
        for path in copied:
            path.unlink(missing_ok=True)
        recovery_snapshot.discard_created(snapshots)
        if isinstance(exc, linked_persistence.LinkedConflict):
            raise HTTPException(409, str(exc)) from exc
        raise


def trash_project(session_factory, data_dir, mark_edited, require_no_linked_dependents, id: str):
    snapshots = []
    try:
        with session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            project = get(s, id, 'project')
            require_no_linked_dependents(s, id)
            if any(run.body.get('status') in ACTIVE or run.body.get('worker_in_flight') for run in records(s, 'run', id)):
                raise HTTPException(409, 'Cancel or finish active runs before moving this project to trash.')
            failures = recovery_snapshot.stage_for_trash(s, [id], data_dir=data_dir, created=snapshots)
            if failures:
                raise HTTPException(409, 'Recovery snapshot could not be created. Review this character in bulk trash.')
            project.body = {**project.body, 'trashed_at': datetime.now(timezone.utc).isoformat()}
        if snapshots:
            recovery_snapshot.cleanup_after_commit(session_factory=session_factory, data_dir=data_dir)
        return {'ok': True}
    except Exception:
        recovery_snapshot.discard_created(snapshots)
        raise


def restore_project(session_factory, data_dir, mark_edited, id: str):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = s.get(Record, id, populate_existing=True)
        if not project or project.kind != 'project' or not project.body.get('trashed_at'):
            raise HTTPException(404, 'project not found')
        project.body = {k: v for k, v in project.body.items() if k != 'trashed_at'}
        s.flush()
        try:
            if linked_persistence._state(project) is not None:
                linked_persistence.read(s, id)
        except linked_persistence.LinkedConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        return serialize(project)


def record_project_open(session_factory, data_dir, mark_edited, id: str):
    # Reads and edits are not opens. Keep this explicit so background refreshes
    # cannot change the shared library's ordering.
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        project.body = {**project.body, 'last_opened_at': datetime.now(timezone.utc).isoformat()}
        return serialize(project)


def set_marker(session_factory, id, body):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        current = project.body.get('marker')
        if current and current['shapes'][0] == body.shape:
            marker = {**current, 'color': body.color}
        else:
            marker = new_marker(s, body.shape, body.color)
        project.body = {**project.body, 'marker': marker}
        return marker


def set_character_cover(session_factory, data_dir, mark_edited, id: str, body):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        if body.asset_id is not None:
            asset = s.get(Record, body.asset_id)
            if not asset or asset.kind != 'asset' or asset.project_id != id or not cover_asset_available(data_dir, asset):
                raise HTTPException(400, 'Choose an available character image.')
        project.body = {**project.body, 'cover_asset_id': body.asset_id}
        return {'cover_asset_id': body.asset_id}


def character_cover_options(session_factory, data_dir, mark_edited, id: str):
    with session_factory() as s:
        project = get(s, id, 'project')
        available = available_cover_assets(data_dir, records(s, 'asset', id))
        selected = project.body.get('cover_asset_id')
        return {'assets': [serialize(asset) for asset in available],
                'selected_asset_id': selected,
                'selection_unavailable': bool(selected and not any(asset.id == selected for asset in available))}


def project(session_factory, data_dir, mark_edited, id: str):
    with session_factory() as s:
        s.connection().exec_driver_sql('BEGIN')
        p = get(s,id,'project')
        cards = records(s, 'card', id)
        local_ids = {row.id for row in cards}
        assets = records(s, 'asset', id)
        data = {'assets': [serialize(row) for row in assets], 'runs': [serialize(row) for row in records(s, 'run', id)]}
        data['cards'] = [serialize(row) for row in cards]
        visibility = records(s, 'history_visibility', id)
        data['cleared_run_ids'] = visibility[0].body.get('run_ids', []) if visibility else []
        archived_cards = records(s, 'archived_card', id)
        data['archived_cards'] = []
        sources = {row.id: row for row in records(s, 'saved_card')}
        for card, row in zip(data['cards'], cards):
            card['edit_version'] = library.version(row.body)
            card['saved_status'] = library.status(row.body, sources)
        for row in archived_cards:
            card = {**row.body, 'id': row.body['archived_card_id'],
                    'created': row.body.get('archived_card_created', row.created.isoformat())}
            card['edit_version'] = library.version(row.body)
            card['saved_status'] = library.status(row.body, sources)
            parent = card.get('parent_id')
            if card.get('archived_linked_parent'):
                card['parent_unavailable'] = bool(parent and parent not in local_ids)
            data['archived_cards'].append(card)
        cleared = {r.body['card_id']: r.body['output_ids'] for r in records(s, 'cleared_preview', id)}
        for card in data['cards']:
            if card['id'] in cleared: card['cleared_output_ids'] = cleared[card['id']]
        main_images = {r.body['card_id']: r.body['asset_id'] for r in records(s, 'card_preview', id)}
        for card in data['cards']:
            if card['id'] in main_images: card['main_image_id'] = main_images[card['id']]
        result = {**serialize(p), **data, 'reference_links': []}
        variant = Record.body['variant']
        direct_children = s.query(Record.id).filter(
            Record.kind == 'project', variant['mode'].as_string() == 'linked',
            variant['parent_id'].as_string() == id,
        ).count()
        if direct_children: result['linked_children'] = direct_children
        if isinstance(p.body.get('variant'), dict) and p.body['variant'].get('mode') == 'linked':
            try:
                view = linked_persistence.read(s, id)
                projected, card_ids = linked_persistence.project_cards(s, id, view)
            except linked_persistence.LinkedConflict as exc:
                raise HTTPException(409, str(exc)) from exc
            result.update(view.resolved.fields)
            result['linked_version'] = view.version
            result['linked_fields'] = view.resolved.provenance['fields']
            for card in data['archived_cards']:
                parent = card.get('parent_id')
                card['parent_unavailable'] = bool(parent and parent not in view.resolved.cards)
            result['cards'] = []
            for origin, projected_id in card_ids.items():
                row = s.get(Record, origin)
                content = projected.resolved.cards[projected_id]
                card = {'id': projected_id, 'created': row.created.isoformat(), **content,
                        'edit_version': library.version(content), 'saved_status': library.status(content, sources),
                        'linked': {'origin_id': origin, 'inherited': origin not in local_ids,
                                   'provenance': view.resolved.provenance['cards'][origin]}}
                if projected_id in cleared: card['cleared_output_ids'] = cleared[projected_id]
                if projected_id in main_images: card['main_image_id'] = main_images[projected_id]
                result['cards'].append(card)
            local_assets = [asset for asset in data['assets'] if asset.get('role') not in linked_persistence.REFERENCE_ROLES]
            for origin, content in projected.resolved.references.items():
                row = s.get(Record, origin)
                target = result['reference_links'] if row.kind == LINK else local_assets
                target.append({'id': origin, 'created': row.created.isoformat(), **content,
                                     'linked': {'inherited': row.project_id != id, 'origin_id': origin}})
            result['assets'] = local_assets
            result['reference_order'] = list(projected.resolved.references)
        else:
            ordered = with_links(s, id, assets)
            result['reference_links'] = [serialize(row) for row in ordered if row.kind == LINK]
            result['reference_order'] = [row.id for row in ordered if row.body.get('role') in linked_persistence.REFERENCE_ROLES]
        return result
