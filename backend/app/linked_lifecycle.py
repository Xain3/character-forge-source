"""Lifecycle operations for persisted linked characters.

Linked creation remains internal until all existing editing routes support it.
"""
from copy import deepcopy
from contextlib import nullcontext
from pathlib import Path
import shutil
from uuid import uuid4

from .reference_links import LINK, remove_reference
from .db import Record, records
from .domain import CardIn
from .linked_persistence import (
    REFERENCE_ROLES, LinkedConflict, _project, _state, descendants, include_trashed,
    project_cards, projected_card_id, read, reference_card_origins,
)


def _migrate_card_history(s, owner, mapping):
    """Move history associations while leaving submitted snapshots immutable."""
    mapping = {old: new for old, new in mapping.items() if old != new}
    for row in records(s, 'run', owner):
        old = row.body.get('card_id')
        if old in mapping:
            row.body = {**row.body, 'card_id': mapping[old]}
    for kind, prefix in (('card_preview', 'card-preview-'), ('cleared_preview', 'cleared-preview-')):
        for row in records(s, kind, owner):
            old = row.body.get('card_id')
            if old not in mapping:
                continue
            target = prefix + mapping[old]
            if s.get(Record, target) is not None:
                raise LinkedConflict('Card history identity collision during detachment.')
            s.add(Record(id=target, kind=kind, project_id=owner,
                         body={**row.body, 'card_id': mapping[old]}, created=row.created))
            s.delete(row)


def _remap_layer(layer, mapping, *, cards=False):
    layer['hidden'] = [mapping.get(key, key) for key in layer['hidden']]
    result = {}
    for key, entries in layer['overrides'].items():
        entries = deepcopy(entries)
        if cards and 'parent_id' in entries:
            parent = entries['parent_id']['value']
            entries['parent_id']['value'] = mapping.get(parent, parent)
        new_key = mapping.get(key, key)
        if new_key in result:
            raise LinkedConflict('Card or reference identity collision during detachment.')
        result[new_key] = entries
    layer['overrides'] = result

def _archive_hidden_card(s, project_id, origin, parent_view, entries, mapping):
    """Materialize hidden local intent without making the card visible."""
    from datetime import datetime, timezone

    source = s.get(Record, origin)
    if source is None or source.kind != 'card' or origin not in parent_view.resolved.cards:
        raise LinkedConflict('The hidden card source is unavailable.')
    card_id = mapping[origin]
    if s.get(Record, card_id) is not None or any(
        row.body.get('archived_card_id') == card_id for row in records(s, 'archived_card', project_id)
    ):
        raise LinkedConflict('A preserved card identity is already in use.')
    data = deepcopy(parent_view.resolved.cards[origin])
    for field, entry in entries.items():
        data[field] = deepcopy(entry['value'])
    try:
        CardIn.model_validate({key: data[key] for key in CardIn.model_fields if key in data})
    except ValueError as exc:
        raise LinkedConflict('The hidden card settings cannot be preserved.') from exc
    parent = data.get('parent_id')
    if parent:
        data['parent_id'] = mapping.get(parent, parent)
        data['archived_linked_parent'] = True
    s.add(Record(kind='archived_card', project_id=project_id, body={
        **data, 'archived_card_id': card_id, 'archived_card_created': source.created.isoformat(),
        'archived_at': datetime.now(timezone.utc).isoformat(),
    }))

def _remap_hidden_card_history(s, project_id, children, origin, new_id):
    """Keep old descendant histories and archived edges attached if restored."""
    for owner in [project_id, *children]:
        if owner != project_id:
            _migrate_card_history(s, owner, {projected_card_id(owner, origin): projected_card_id(owner, new_id)})
        for archived in records(s, 'archived_card', owner):
            if archived.body.get('parent_id') == origin:
                archived.body = {**archived.body, 'parent_id': new_id}


def _local_reference_scopes(owner, view, origins):
    scopes = reference_card_origins(view.resolved, additional_card_origins=origins)
    return {key: target for key, target in scopes.items()
            if isinstance(target, str) and target in origins
            and view.resolved.provenance['references'][key]['owner'] == owner}


def _remap_local_references(s, owner, view, mapping):
    for key, origin in _local_reference_scopes(owner, view, mapping).items():
        reference = s.get(Record, key)
        reference.body = {**reference.body, 'card_id': mapping[origin]}


def detach_in_transaction(s, project_id, expected_version, *, data_dir, copied):
    """Materialize one child in the caller's transaction; caller cleans copied files on failure."""
    from datetime import datetime, timedelta, timezone

    project = _project(s, project_id)
    state = _state(project)
    if state is None:
        raise LinkedConflict('Character is not linked.')
    view = read(s, project_id)
    if view.version != expected_version:
        raise LinkedConflict('Linked character changed. Reload and try again.')
    children = descendants(s, project_id)
    child_views = {child: read(s, child) for child in children}
    local_cards = {row.id: row for row in records(s, 'card', project_id)}
    local_refs = {row.id: row for kind in ('asset', LINK) for row in records(s, kind, project_id)}
    _, card_map = project_cards(s, project_id, view)
    # Captured assignments are local but can be interleaved with inherited inputs.
    ordered_refs = [key for key in view.resolved.references
                    if key not in local_refs or 'detached_position' in local_refs[key].body]
    local_reference_dates = [
        local_refs[key].created.replace(tzinfo=None)
        for key in view.resolved.references if key in local_refs
    ]
    reference_anchor = (min(local_reference_dates) if local_reference_dates
                        else datetime.now(timezone.utc).replace(tzinfo=None))
    # Independent records sort by creation time, so place materialized references
    # before local references in their already-resolved order.
    reference_created = {
        key: reference_anchor - timedelta(microseconds=len(ordered_refs) - index)
        for index, key in enumerate(ordered_refs)
    }
    hidden_edits = {origin: state['cards']['overrides'][origin]
                    for origin in state['cards']['hidden']
                    if state['cards']['overrides'].get(origin)}
    parent_view = read(s, state['parent_id']) if hidden_edits else None
    for origin in hidden_edits:
        card_map[origin] = projected_card_id(project_id, origin)
    for origin, entries in hidden_edits.items():
        _archive_hidden_card(s, project_id, origin, parent_view, entries, card_map)
    ref_map = {key: (key if key in local_refs else uuid4().hex) for key in view.resolved.references}
    family = {project_id, *children}
    # A surviving link can use an ancestor's output or a hidden source. Neither
    # appears as a visible asset in ref_map. Copy each backing image only once.
    hidden_assets = {}
    source_ids = {ref['asset_id'] for ref in view.resolved.references.values() if 'asset_id' in ref}
    for owner in family:
        source_ids.update(link.body['asset_id'] for link in records(s, LINK, owner))
    for source_id in source_ids - ref_map.keys():
        image = s.get(Record, source_id)
        if image is None or image.kind != 'asset' or image.body.get('role') == 'deleted':
            raise LinkedConflict('A reference image is missing. Restore it before detaching.')
        if image.project_id not in family:
            ref_map[source_id] = uuid4().hex
            hidden_assets[source_id] = image
    for owner in family:
        for existing in records(s, 'asset', owner):
            finish = existing.body.get('finish')
            frame_id = finish.get('frame_id') if isinstance(finish, dict) else None
            frame = s.get(Record, frame_id) if frame_id else None
            if frame_id and (frame is None or frame.kind != 'asset'):
                raise LinkedConflict('An image references a missing frame. Restore it before detaching.')
            if frame and frame.project_id not in family and frame_id not in ref_map:
                if frame.body.get('role') not in ('frame', 'archived'):
                    raise LinkedConflict('An image references an invalid frame.')
                ref_map[frame_id] = uuid4().hex
                hidden_assets[frame_id] = frame
    inherited = {key for key, value in card_map.items() if key != value}
    _migrate_card_history(s, project_id, {key: card_map[key] for key in inherited})
    for owner in children:
        child_view = child_views[owner]
        _, projected = project_cards(s, owner, child_view)
        _migrate_card_history(s, owner, {projected.get(key, projected_card_id(owner, key)): projected_card_id(owner, card_map[key])
                                        for key in inherited})
        _remap_local_references(s, owner, child_view, {key: card_map[key] for key in inherited})
    for key, body in view.resolved.cards.items():
        data = deepcopy(body)
        parent = data.get('parent_id')
        if parent:
            data['parent_id'] = card_map.get(parent, parent)
        if key in local_cards:
            local_cards[key].body = data
        else:
            s.add(Record(id=card_map[key], kind='card', project_id=project_id, body=data))
    asset_dir = Path(data_dir) / 'assets'
    scopes = reference_card_origins(view.resolved, additional_card_origins=card_map)
    for key, body in view.resolved.references.items():
        target = scopes[key]
        target = card_map.get(target, target) if isinstance(target, str) else target
        if key in local_refs:
            if key in reference_created:
                local_refs[key].created = reference_created[key]
                local_refs[key].body = {k: v for k, v in local_refs[key].body.items() if k != 'detached_position'}
            if target != body.get('card_id'):
                local_refs[key].body = {**local_refs[key].body, 'card_id': target}
            continue
        if body.get('asset_id') in ref_map:
            s.add(Record(id=ref_map[key], kind=LINK, project_id=project_id, created=reference_created[key],
                         body={'role': body['role'], 'asset_id': ref_map[body['asset_id']], 'card_id': target}))
            continue
        path = body.get('path')
        if not isinstance(path, str) or not path or (asset_dir / path).resolve().parent != asset_dir.resolve():
            raise LinkedConflict('Invalid reference path.')
        source = asset_dir / path
        destination = asset_dir / ('project-copy-' + ref_map[key] + source.suffix)
        try:
            with source.open('rb') as src, destination.open('xb') as dst:
                copied.append(destination)
                shutil.copyfileobj(src, dst)
        except OSError as exc:
            raise LinkedConflict('Could not preserve a reference file.') from exc
        data = deepcopy(body)
        data['path'] = destination.name
        if target is not None:
            data['card_id'] = target
        data.pop('origin_asset_id', None)
        data.pop('asset_id', None)
        data.pop('run_id', None)
        data.pop('source_id', None)
        s.add(Record(id=ref_map[key], kind='asset', project_id=project_id, body=data,
                     created=reference_created[key]))
    for key, image in hidden_assets.items():
        path = image.body.get('path')
        if not isinstance(path, str) or not path or (asset_dir / path).resolve().parent != asset_dir.resolve():
            raise LinkedConflict('Invalid reference path.')
        destination = asset_dir / ('project-copy-' + ref_map[key] + Path(path).suffix)
        try:
            with (asset_dir / path).open('rb') as src, destination.open('xb') as dst:
                copied.append(destination)
                shutil.copyfileobj(src, dst)
        except OSError as exc:
            raise LinkedConflict('Could not preserve a reference file.') from exc
        data = {'name': image.body.get('name'), 'path': destination.name, 'role': 'archived'}
        s.add(Record(id=ref_map[key], kind='asset', project_id=project_id, body=data))
    for child_id in children:
        child = _project(s, child_id)
        child_state = deepcopy(_state(child))
        _remap_layer(child_state['cards'], card_map, cards=True)
        _remap_layer(child_state['references'], ref_map)
        child.body = {**child.body, 'variant': child_state}
        for card in records(s, 'card', child_id):
            parent = card.body.get('parent_id')
            if parent in card_map and card_map[parent] != parent:
                card.body = {**card.body, 'parent_id': card_map[parent]}
    for owner in family:
        for card in records(s, 'archived_card', owner):
            parent = card.body.get('parent_id')
            if owner == project_id and parent:
                card.body = {**card.body, 'archived_linked_parent': True}
            if parent in card_map and card_map[parent] != parent:
                card.body = {**card.body, 'parent_id': card_map[parent]}
    for owner in family:
        for link in records(s, LINK, owner):
            source_id = link.body['asset_id']
            if source_id in ref_map and ref_map[source_id] != source_id:
                link.body = {**link.body, 'asset_id': ref_map[source_id]}
        for existing in records(s, 'asset', owner):
            finish = existing.body.get('finish')
            frame_id = finish.get('frame_id') if isinstance(finish, dict) else None
            if frame_id in ref_map and ref_map[frame_id] != frame_id:
                existing.body = {**existing.body, 'finish': {**finish, 'frame_id': ref_map[frame_id]}}
    project.body = {**project.body, **view.resolved.fields,
                    'variant': {'mode': 'independent', 'parent_id': state['parent_id']}}
    s.flush()
    read(s, project_id)
    for child in children:
        read(s, child)
    return {'id': project_id, 'cards': card_map, 'references': ref_map}

def detach(project_id, expected_version, *, session_factory, data_dir):
    """Materialize one child atomically and clean copied files on failure."""
    copied = []
    try:
        with session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            return detach_in_transaction(s, project_id, expected_version,
                                         data_dir=data_dir, copied=copied)
    except Exception:
        for path in copied:
            path.unlink(missing_ok=True)
        raise


def preserve_and_remove_reference(asset_id, expected_versions, *, choices=None, session_factory, data_dir,
                                  target_project_id=None, replacement_image=None, replacement_name=None):
    """Archive an active reference, preserving it in each direct linked child.

    Callers supply versions for the source and every descendant seen in a
    preview. All mutations and remappings share one write transaction.
    """
    from .service import mark_project_edited, validate_added_reference

    copied = []
    try:
        with session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            asset = s.get(Record, asset_id, populate_existing=True)
            if asset is None or asset.kind not in ('asset', LINK) or asset.body.get('role') not in REFERENCE_ROLES:
                raise LinkedConflict('The active reference is no longer available.')
            replacing = replacement_image is not None
            source_id = target_project_id if target_project_id is not None else asset.project_id
            _project(s, source_id)
            child_ids = descendants(s, source_id)
            owners = [source_id, *child_ids]
            if not isinstance(expected_versions, dict) or set(expected_versions) != set(owners):
                raise LinkedConflict('Linked dependencies changed. Review them again.')
            views = {owner: read(s, owner) for owner in owners}
            if asset_id not in views[source_id].resolved.references:
                raise LinkedConflict('The active reference is no longer available in this character.')
            reference_target = reference_card_origins(views[source_id].resolved)[asset_id]
            if any(views[owner].version != expected_versions[owner] for owner in owners):
                raise LinkedConflict('Linked dependencies changed. Review them again.')
            projects = {owner: _project(s, owner) for owner in child_ids}
            direct = [owner for owner in child_ids if _state(projects[owner])['parent_id'] == source_id]
            if choices is not None and (set(choices) != set(direct) or any(value not in ('preserve', 'remove') for value in choices.values())):
                raise LinkedConflict('Linked dependencies changed. Review them again.')
            if replacing and choices is None:
                raise LinkedConflict('Choose what happens in each linked branch.')
            branches = {child: [child, *descendants(s, child)] for child in direct}
            preserved = []
            asset_dir = Path(data_dir) / 'assets'
            content = views[source_id].resolved.references[asset_id]
            path = content.get('path')
            if not isinstance(path, str) or not path or (asset_dir / path).resolve().parent != asset_dir.resolve():
                raise LinkedConflict('Invalid reference path.')
            replacement_id = None
            if replacing:
                replacement_id = uuid4().hex
                # Project-copy files are recovered by the existing orphan cleanup
                # if the process exits between writing the image and commit.
                destination = asset_dir / ('project-copy-' + replacement_id + '.png')
                copied.append(destination)
                replacement_image.save(destination)
                replacement = {'role': asset.body['role'], 'path': destination.name,
                               'name': replacement_name or asset.body['role']}
                if reference_target is not None:
                    replacement['card_id'] = reference_target
                s.add(Record(id=replacement_id, kind='asset', project_id=source_id, body=replacement))
            for child in direct:
                hidden = asset_id not in views[child].resolved.references
                remove = choices is not None and choices[child] == 'remove'
                if hidden or remove:
                    used = any(isinstance(row.body.get('finish'), dict) and row.body['finish'].get('frame_id') == asset_id
                               for owner in branches[child] for row in records(s, 'asset', owner))
                    for owner in branches[child]:
                        project = projects[owner]
                        state = deepcopy(_state(project))
                        state['references']['hidden'] = [key for key in state['references']['hidden'] if key != asset_id]
                        state['references']['overrides'].pop(asset_id, None)
                        project.body = {**project.body, 'variant': state}
                    if replacing and not remove:
                        child_project = projects[child]
                        state = deepcopy(_state(child_project))
                        state['references']['hidden'].append(replacement_id)
                        child_project.body = {**child_project.body, 'variant': state}
                    if not used:
                        continue
                new_id = uuid4().hex
                destination = asset_dir / ('project-copy-' + new_id + Path(path).suffix)
                try:
                    with (asset_dir / path).open('rb') as src, destination.open('xb') as dst:
                        copied.append(destination)
                        shutil.copyfileobj(src, dst)
                except OSError as exc:
                    raise LinkedConflict('Could not preserve a reference file.') from exc
                data = deepcopy(content)
                data.pop('asset_id', None)
                data.update(path=destination.name)
                if reference_target is not None:
                    data['card_id'] = reference_target
                if hidden or remove: data['role'] = 'archived'
                data.pop('run_id', None)
                data.pop('source_id', None)
                s.add(Record(id=new_id, kind='asset', project_id=child, body=data))
                preserved.append(child)
                for owner in branches[child]:
                    project = projects[owner]
                    if not hidden and not remove:
                        state = deepcopy(_state(project))
                        _remap_layer(state['references'], {asset_id: new_id})
                        if replacing and owner == child:
                            state['references']['hidden'].append(replacement_id)
                        project.body = {**project.body, 'variant': state}
                    for row in records(s, 'asset', owner):
                        finish = row.body.get('finish')
                        if isinstance(finish, dict) and finish.get('frame_id') == asset_id:
                            row.body = {**row.body, 'finish': {**finish, 'frame_id': new_id}}
            if asset.project_id == source_id:
                remove_reference(s, asset)
            else:
                project = _project(s, source_id)
                state = deepcopy(_state(project))
                state['references']['hidden'].append(asset_id)
                project.body = {**project.body, 'variant': state}
            s.flush()
            for owner in owners:
                resolved = read(s, owner).resolved
                if replacing:
                    validate_added_reference(s, resolved, replacement_id)
            for owner in [source_id, *direct]:
                mark_project_edited(s, owner)
            result = {'id': asset_id, 'preserved_children': preserved}
            if replacing: result['replacement_id'] = replacement_id
            return result
    except Exception:
        for path in copied:
            path.unlink(missing_ok=True)
        raise


def preserve_and_remove_references(asset_ids, expected_versions, choices, *, session_factory, data_dir,
                                   target_project_id, session=None, created_files=None):
    """Remove a reviewed set of references in one transaction.

    The version map is checked once against the original graph. All branch
    choices are then applied against that same resolved snapshot so removals in
    the set cannot make later choices appear stale.
    """
    from .service import mark_project_edited

    copied = created_files if created_files is not None else []
    try:
        transaction = session_factory.begin() if session is None else nullcontext(session)
        with transaction as s:
            if session is None:
                s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            _project(s, target_project_id)
            child_ids = descendants(s, target_project_id)
            owners = [target_project_id, *child_ids]
            if not isinstance(expected_versions, dict) or set(expected_versions) != set(owners):
                raise LinkedConflict('Linked dependencies changed. Review them again.')
            views = {owner: read(s, owner) for owner in owners}
            if any(views[owner].version != expected_versions[owner] for owner in owners):
                raise LinkedConflict('Linked dependencies changed. Review them again.')
            if not isinstance(asset_ids, list) or not asset_ids or len(set(asset_ids)) != len(asset_ids):
                raise LinkedConflict('Select distinct references and review them again.')
            selected = {}
            for asset_id in asset_ids:
                asset = s.get(Record, asset_id, populate_existing=True)
                if (asset is None or asset.kind != 'asset' or asset.body.get('role') not in REFERENCE_ROLES
                        or asset_id not in views[target_project_id].resolved.references):
                    raise LinkedConflict('A selected reference is no longer available. Review the selection again.')
                selected[asset_id] = asset
            projects = {owner: _project(s, owner) for owner in child_ids}
            direct = [owner for owner in child_ids
                      if _state(projects[owner])['parent_id'] == target_project_id]
            if set(choices) != set(asset_ids):
                raise LinkedConflict('Linked dependencies changed. Review them again.')
            for asset_id in asset_ids:
                if (not isinstance(choices[asset_id], dict) or set(choices[asset_id]) != set(direct)
                        or any(value not in ('preserve', 'remove') for value in choices[asset_id].values())):
                    raise LinkedConflict('Linked dependencies changed. Review them again.')

            branches = {child: [child, *descendants(s, child)] for child in direct}
            asset_dir = Path(data_dir) / 'assets'
            preserved = {asset_id: [] for asset_id in asset_ids}
            target_project = _project(s, target_project_id)
            reference_targets = reference_card_origins(views[target_project_id].resolved)
            for asset_id, asset in selected.items():
                path = asset.body.get('path')
                if not isinstance(path, str) or not path or (asset_dir / path).resolve().parent != asset_dir.resolve():
                    raise LinkedConflict('Invalid reference path.')
                for child in direct:
                    hidden = asset_id not in views[child].resolved.references
                    remove = choices[asset_id][child] == 'remove'
                    if hidden or remove:
                        used = any(
                            isinstance(row.body.get('finish'), dict)
                            and row.body['finish'].get('frame_id') == asset_id
                            for owner in branches[child] for row in records(s, 'asset', owner)
                        )
                        for owner in branches[child]:
                            project = projects[owner]
                            state = deepcopy(_state(project))
                            state['references']['hidden'] = [key for key in state['references']['hidden'] if key != asset_id]
                            state['references']['overrides'].pop(asset_id, None)
                            project.body = {**project.body, 'variant': state}
                        if not used:
                            continue
                    new_id = uuid4().hex
                    destination = asset_dir / ('project-copy-' + new_id + Path(path).suffix)
                    try:
                        with (asset_dir / path).open('rb') as src, destination.open('xb') as dst:
                            copied.append(destination)
                            shutil.copyfileobj(src, dst)
                    except OSError as exc:
                        raise LinkedConflict('Could not preserve a reference file.') from exc
                    data = deepcopy(asset.body)
                    data.update(path=destination.name)
                    if reference_targets[asset_id] is not None:
                        data['card_id'] = reference_targets[asset_id]
                    if hidden or remove:
                        data['role'] = 'archived'
                    data.pop('run_id', None)
                    data.pop('source_id', None)
                    s.add(Record(id=new_id, kind='asset', project_id=child, body=data))
                    preserved[asset_id].append(child)
                    for owner in branches[child]:
                        project = projects[owner]
                        if not hidden and not remove:
                            state = deepcopy(_state(project))
                            _remap_layer(state['references'], {asset_id: new_id})
                            project.body = {**project.body, 'variant': state}
                        for row in records(s, 'asset', owner):
                            finish = row.body.get('finish')
                            if isinstance(finish, dict) and finish.get('frame_id') == asset_id:
                                row.body = {**row.body, 'finish': {**finish, 'frame_id': new_id}}

                if asset.project_id == target_project_id:
                    asset.body = {**asset.body, 'role': 'archived'}
                else:
                    state = deepcopy(_state(target_project))
                    if asset_id not in state['references']['hidden']:
                        state['references']['hidden'].append(asset_id)
                    target_project.body = {**target_project.body, 'variant': state}

            s.flush()
            for owner in owners:
                read(s, owner)
            for owner in [target_project_id, *direct]:
                mark_project_edited(s, owner)
            return {'preserved_children': preserved}
    except Exception:
        for path in copied:
            path.unlink(missing_ok=True)
        raise


def _capture_card_references(s, owner, view, state, origin, local_id, children):
    """Capture assignments, not files: the character still belongs to the linked family."""
    mapping = {origin: local_id}
    scopes = reference_card_origins(view.resolved, additional_card_origins=mapping)
    captured = {}
    for index, (key, target) in enumerate(scopes.items()):
        if target != origin or view.resolved.provenance['references'][key]['owner'] == owner:
            continue
        reference = view.resolved.references[key]
        captured[key] = uuid4().hex
        state['references']['hidden'].append(key)
        s.add(Record(id=captured[key], kind=LINK, project_id=owner, body={
            'asset_id': reference.get('asset_id', key), 'role': reference['role'],
            'card_id': local_id, 'detached_position': index,
        }))
    _remap_local_references(s, owner, view, mapping)
    for child_id, child_view in children.items():
        _remap_local_references(s, child_id, child_view, mapping)
    if captured:
        # Even independently archived descendants may mask the old assignments.
        for child_id in descendants(s, owner):
            child = _project(s, child_id)
            child_state = deepcopy(_state(child))
            _remap_layer(child_state['references'], captured)
            child.body = {**child.body, 'variant': child_state}


def release_archived_card_references(s, project_id, card_id):
    """Release only this card's local assignments, never their backing images."""
    assignments = s.query(Record).filter(
        Record.project_id == project_id, Record.kind.in_((LINK, 'asset')),
        Record.body['card_id'].as_string() == card_id,
        Record.body['role'].as_string().in_(REFERENCE_ROLES),
    ).all()
    if not assignments:
        return
    removed = {row.id for row in assignments}
    for row in assignments:
        remove_reference(s, row)
    with include_trashed():
        children = descendants(s, project_id)
        for owner in children:
            child = _project(s, owner)
            state = deepcopy(_state(child))
            layer = state['references']
            if removed.intersection(layer['hidden']) or removed.intersection(layer['overrides']):
                layer['hidden'] = [key for key in layer['hidden'] if key not in removed]
                for key in removed:
                    layer['overrides'].pop(key, None)
                child.body = {**child.body, 'variant': state}
        s.flush()
        for owner in [project_id, *children]:
            read(s, owner)


def detach_card(s, project_id, card_id, expected_version):
    """Materialize one inherited card while retaining its projected identity.

    Caller must hold a write transaction. Descendant run and preview
    associations are migrated without changing submitted snapshots.
    """
    from .service import mark_project_edited

    project = _project(s, project_id)
    state = deepcopy(_state(project))
    if state is None:
        raise LinkedConflict('Character is not linked.')
    view = read(s, project_id)
    if view.version != expected_version:
        raise LinkedConflict('Linked character changed. Reload and try again.')
    _, ids = project_cards(s, project_id, view)
    origin = next((key for key, value in ids.items() if value == card_id), None)
    if origin is None or origin == card_id:
        raise LinkedConflict('Choose an inherited card to detach.')
    children = descendants(s, project_id)
    local_cards = {row.id for row in records(s, 'card', project_id)}
    child_views = {child: read(s, child) for child in children}
    for child, child_view in child_views.items():
        _, projected = project_cards(s, child, child_view)
        _migrate_card_history(s, child, {projected.get(origin, projected_card_id(child, origin)):
                                        projected_card_id(child, card_id)})
    mapping = {origin: card_id}
    _capture_card_references(s, project_id, view, state, origin, card_id, child_views)
    data = deepcopy(view.resolved.cards[origin])
    if data.get('parent_id') in mapping:
        data['parent_id'] = mapping[data['parent_id']]
    _remap_layer(state['cards'], mapping, cards=True)
    for child_origin, body in view.resolved.cards.items():
        if child_origin != origin and child_origin not in local_cards and body.get('parent_id') == origin:
            entries = state['cards']['overrides'].setdefault(child_origin, {})
            entries.setdefault('parent_id', {'mode': 'override', 'value': card_id})
    state['cards']['overrides'].pop(card_id, None)
    state['cards']['hidden'].append(origin)
    project.body = {**project.body, 'variant': state}
    s.add(Record(id=card_id, kind='card', project_id=project_id, body=data))
    for owner in [project_id, *children]:
        if owner != project_id:
            child = _project(s, owner)
            child_state = deepcopy(_state(child))
            _remap_layer(child_state['cards'], mapping, cards=True)
            child.body = {**child.body, 'variant': child_state}
        for local in records(s, 'card', owner):
            if local.body.get('parent_id') == origin:
                local.body = {**local.body, 'parent_id': card_id}
        for archived in records(s, 'archived_card', owner):
            if archived.body.get('parent_id') == origin:
                archived.body = {**archived.body, 'parent_id': card_id}
    s.flush()
    result = read(s, project_id)
    for child in children:
        read(s, child)
    mark_project_edited(s, project_id)
    return result


def card_branch_removal_blockers(s, card_id, owners, views):
    """List local work that would be orphaned by removing a branch's card."""
    blockers = []
    for owner in owners:
        project = _project(s, owner)
        state = _state(project)
        reasons = []
        if state['cards']['overrides'].get(card_id) or _local_reference_scopes(owner, views[owner], {card_id}):
            reasons.append('local_changes')
        if any(value.get('parent_id') == card_id for value in views[owner].resolved.cards.values()):
            reasons.append('active_connections')
        if any(origin in state['cards']['hidden'] and
               entries.get('parent_id', {}).get('value') == card_id
               for origin, entries in state['cards']['overrides'].items()):
            reasons.append('active_connections')
        if any(row.body.get('parent_id') == card_id for row in records(s, 'archived_card', owner)):
            reasons.append('archived_connections')
        if reasons:
            blockers.append({'id': owner, 'name': project.body['name'], 'reasons': reasons})
    return blockers


def _linked_depth(s, project_id, ancestor_id):
    current = project_id
    depth = 0
    while current != ancestor_id:
        state = _state(_project(s, current))
        if state is None:
            return None
        current = state['parent_id']
        depth += 1
    return depth


def _preserve_blocked_card(s, owner, origin, view, blocked_owners):
    """Keep a blocked descendant's card and its connection/history identity locally."""
    state = _state(_project(s, owner))
    if origin in view.resolved.cards:
        _, ids = project_cards(s, owner, view)
        local_id = ids[origin]
        detach_card(s, owner, local_id, view.version)
        return local_id

    entries = deepcopy(state['cards']['overrides'].get(origin, {}))
    parent_id = state['parent_id']
    parent_view = read(s, parent_id)
    while origin not in parent_view.resolved.cards:
        parent_state = _state(_project(s, parent_id))
        if parent_state is None:
            raise LinkedConflict('The hidden card source is unavailable.')
        parent_id = parent_state['parent_id']
        parent_view = read(s, parent_id)
    local_id = projected_card_id(owner, origin)
    _archive_hidden_card(s, owner, origin, parent_view, entries, {origin: local_id})
    children = set(descendants(s, owner))
    # A deeper blocker gets its own archived copy. Leave that subtree's
    # connections and history alone.
    for blocked_child in children & blocked_owners:
        children.discard(blocked_child)
        children.difference_update(descendants(s, blocked_child))
    _remap_hidden_card_history(s, owner, children, origin, local_id)
    for related_owner in [owner, *children]:
        for row in records(s, 'card', related_owner):
            if row.body.get('parent_id') == origin:
                row.body = {**row.body, 'parent_id': local_id}
    project = _project(s, owner)
    state = deepcopy(_state(project))
    _capture_card_references(s, owner, view, state, origin, local_id,
                             {child: read(s, child) for child in children})
    state['cards']['overrides'].pop(origin, None)
    # The card is already hidden here or by an ancestor.
    project.body = {**project.body, 'variant': state}
    s.flush()
    return None

def preserve_and_remove_card(s, card_id, expected_versions, choices=None):
    """Archive a source card after preserving its resolved form in linked children.

    Call under BEGIN IMMEDIATE; the caller owns transaction commit and rollback.
    """
    from datetime import datetime, timezone
    from .service import mark_project_edited

    card = s.get(Record, card_id, populate_existing=True)
    if card is None or card.kind != 'card':
        raise LinkedConflict('The source card is no longer available.')
    source_id = card.project_id
    _project(s, source_id)
    if any(row.id != card_id and row.body.get('parent_id') == card_id
           for row in records(s, 'card', source_id)):
        raise LinkedConflict('Disconnect dependent cards first.')
    children = descendants(s, source_id)
    owners = [source_id, *children]
    if not isinstance(expected_versions, dict) or set(expected_versions) != set(owners):
        raise LinkedConflict('Linked dependencies changed. Review them again.')
    views = {owner: read(s, owner) for owner in owners}
    if any(views[owner].version != expected_versions[owner] for owner in owners):
        raise LinkedConflict('Linked dependencies changed. Review them again.')
    direct = [owner for owner in children if _state(_project(s, owner))['parent_id'] == source_id]
    valid_choices = ('preserve', 'remove', 'remove_preserving')
    if choices is not None and (set(choices) != set(direct) or any(value not in valid_choices for value in choices.values())):
        raise LinkedConflict('Linked dependencies changed. Review them again.')
    branches = {child: [child, *descendants(s, child)] for child in direct}
    for child in direct:
        if choices is not None and choices[child] == 'remove':
            blockers = card_branch_removal_blockers(s, card_id, branches[child], views)
            if blockers:
                names = ', '.join(item['name'] for item in blockers)
                raise LinkedConflict(f'Preserve this branch or resolve its card edits and connections first: {names}.')
    preserved = []
    preserved_independently = []
    for child in direct:
        if choices is not None and choices[child] in ('remove', 'remove_preserving'):
            if choices[child] == 'remove_preserving':
                blockers = card_branch_removal_blockers(s, card_id, branches[child], views)
                blocked_owners = {blocker['id'] for blocker in blockers}
                localized = []
                ordered = sorted(blockers, key=lambda item: _linked_depth(s, item['id'], child))
                # Visible copies change the origin below them. Hidden copies instead
                # capture their own assignments before a higher archive masks them.
                visible = [item for item in ordered if card_id in views[item['id']].resolved.cards]
                hidden = [item for item in reversed(ordered) if card_id not in views[item['id']].resolved.cards]
                for blocker in visible + hidden:
                    owner = blocker['id']
                    origin = card_id
                    for ancestor, new_origin in localized:
                        if _linked_depth(s, owner, ancestor) is not None:
                            origin = new_origin
                    current_view = read(s, owner)
                    new_origin = _preserve_blocked_card(s, owner, origin, current_view, blocked_owners)
                    if new_origin is not None:
                        localized.append((owner, new_origin))
                preserved_independently.extend(item['id'] for item in ordered)
            for owner in branches[child]:
                project = _project(s, owner)
                state = deepcopy(_state(project))
                state['cards']['hidden'] = [key for key in state['cards']['hidden'] if key != card_id]
                state['cards']['overrides'].pop(card_id, None)
                project.body = {**project.body, 'variant': state}
            continue
        state = _state(_project(s, child))
        if card_id not in views[child].resolved.cards:
            entries = state['cards']['overrides'].get(card_id)
            if entries or any(_local_reference_scopes(owner, views[owner], {card_id}) for owner in branches[child]):
                new_id = projected_card_id(child, card_id)
                _archive_hidden_card(s, child, card_id, views[source_id], entries or {}, {card_id: new_id})
                children = branches[child][1:]
                _remap_hidden_card_history(s, child, children, card_id, new_id)
                project = _project(s, child)
                state = deepcopy(state)
                _capture_card_references(s, child, views[child], state, card_id, new_id,
                                         {owner: views[owner] for owner in children})
                project.body = {**project.body, 'variant': state}
                preserved.append(child)
            continue
        _, ids = project_cards(s, child, views[child])
        detach_card(s, child, ids[card_id], views[child].version)
        preserved.append(child)
    # The source card must remain available until every direct child has been
    # materialized. Remove their masks and the source in the same transaction.
    for child in direct:
        if choices is not None and choices[child] in ('remove', 'remove_preserving'): continue
        project = _project(s, child)
        state = deepcopy(_state(project))
        state['cards']['hidden'].remove(card_id)
        state['cards']['overrides'].pop(card_id, None)
        project.body = {**project.body, 'variant': state}
    s.add(Record(kind='archived_card', project_id=source_id,
                 body={**card.body, 'archived_card_id': card.id,
                       'archived_card_created': card.created.isoformat(),
                       **({'archived_linked_parent': True}
                          if card.body.get('parent_id') and _state(_project(s, source_id)) is not None else {}),
                       'archived_at': datetime.now(timezone.utc).isoformat()}))
    s.delete(card)
    s.flush()
    for owner in owners:
        read(s, owner)
    mark_project_edited(s, source_id)
    return {'id': card_id, 'preserved_children': preserved,
            'preserved_independently': preserved_independently}
