"""Card editing, archive, and batch operations."""
from copy import deepcopy
from datetime import datetime
from uuid import uuid4

from fastapi import HTTPException

from .. import saved_cards as library, linked_persistence
from ..db import Record, records, serialize
from ..domain import ArchivedCardActionIn, CardIn, CardEditIn, CardExportOptionsIn, ClearPreviewIn, MainImageIn, BatchTagIn, BatchCardsIn, BatchExportOptionsIn, validate_graph
from ..service import ACTIVE, get, submit
from .assets import normalize_uploaded_image
from .linked_support import resolve_project_card

def create_card(deps, id: str, body: CardIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s,id,'project')
        if linked_persistence._state(project) is not None:
            raise HTTPException(409, 'Use the linked card endpoint for this character.')
        data = body.model_dump(); deps.validate_preset_source(s, data.get('preset_source'))
        r = Record(id=uuid4().hex,kind='card',project_id=id,body=data)
        validate_graph([serialize(c) for c in records(s,'card',id)] + [{'id': r.id, **r.body}]); deps.mark_edited(s, id); s.add(r); s.flush()
        deps.validate_linked_descendants(s, id)
        return serialize(r)


def edit_card(deps, id: str, body: CardEditIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r = get(s,id,'card')
        if linked_persistence._state(get(s, r.project_id, 'project')) is not None:
            raise HTTPException(409, 'Use the linked card endpoint for this character.')
        if body.base_version is not None: library.check_card(r, body.base_version)
        data = body.model_dump(exclude={'base_version', 'saved_revision'})
        trusted = None
        if r.body.get('saved_source'):
            source = deepcopy(r.body['saved_source'])
            if body.saved_revision is not None:
                saved = get(s, source['saved_card_id'], 'saved_card')
                trusted = library.revision(saved, body.saved_revision)['card']
                source['revision'] = body.saved_revision
            data['saved_source'] = source
        elif body.saved_revision is not None:
            raise ValueError('This card has no saved source.')
        source_changed = data.get('preset_source') is not None and data['preset_source'] != r.body.get('preset_source')
        deps.retain_preset_source(data, r.body, trusted)
        if source_changed: library.check_card(r, body.base_version)
        if 'export_options' not in body.model_fields_set:
            data['export_options'] = r.body.get('export_options')
        if 'provenance' in r.body:
            data['provenance'] = r.body['provenance']
        validate_graph([{'id': c.id, **(data if c.id == id else c.body)} for c in records(s,'card',r.project_id)])
        if r.body != data: deps.mark_edited(s, r.project_id)
        r.body = data
        deps.validate_linked_descendants(s, r.project_id)
        return serialize(r)


def edit_card_export_options(deps, id: str, body: CardExportOptionsIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        card = get(s, id, 'card')
        deps.require_unlinked_card_operation(s, card.project_id)
        if body.base_version is not None: library.check_card(card, body.base_version)
        options = body.model_dump(exclude={'base_version'})
        if card.body.get('export_options') != options:
            deps.mark_edited(s, card.project_id)
            card.body = {**card.body, 'export_options': options}
        sources = {row.id: row for row in records(s, 'saved_card')}
        return {**serialize(card), 'edit_version': library.version(card.body),
                'saved_status': library.status(card.body, sources)}


def clear_card_preview(deps, id: str, body: ClearPreviewIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        card = get(s, id, 'card')
        outputs = {output for run in records(s, 'run', card.project_id) if run.body['card_id'] == id for output in run.body.get('outputs', [])}
        if not set(body.output_ids).issubset(outputs): raise ValueError('The card images have changed. Reopen the image and try again.')
        row = s.get(Record, 'cleared-preview-' + id)
        hidden = set(row.body['output_ids']) if row else set()
        data = {'card_id': id, 'output_ids': sorted(hidden | set(body.output_ids))}
        if row: row.body = data
        else: s.add(Record(id='cleared-preview-' + id, kind='cleared_preview', project_id=card.project_id, body=data))
        main = s.get(Record, 'card-preview-' + id)
        if main: s.delete(main)
        deps.mark_edited(s, card.project_id)
    return {'ok': True}


def set_card_main_image(deps, id: str, body: MainImageIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        card = get(s, id, 'card')
        asset = get(s, body.asset_id, 'asset')
        if not asset.body.get('run_id'):
            raise ValueError('Choose an available image from this card.')
        run = get(s, asset.body.get('run_id'), 'run')
        if asset.project_id != card.project_id or run.body['card_id'] != id or asset.id not in run.body['outputs']:
            raise ValueError('Choose an available image from this card.')
        if asset.body['role'] != 'output' or not (deps.data_dir / 'assets' / asset.body['path']).is_file():
            raise ValueError('This image is no longer available.')
        row = s.get(Record, 'card-preview-' + id)
        data = {'card_id': id, 'asset_id': asset.id}
        if row: row.body = data
        else: s.add(Record(id='card-preview-' + id, kind='card_preview', project_id=card.project_id, body=data))
        deps.mark_edited(s, card.project_id)
    return {'ok': True}


def upload_card_image(deps, project_id, card_id, data, filename):
    image = normalize_uploaded_image(data)
    asset_id, run_id = uuid4().hex, uuid4().hex
    path = asset_id + '.png'
    destination = deps.data_dir / 'assets' / path
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            card, _ = resolve_project_card(s, project_id, card_id)
            card_runs = [run for run in records(s, 'run', project_id) if run.body['card_id'] == card_id]
            last_run = card_runs[-1] if card_runs else None
            active_run_ids = [run.id for run in card_runs if run.body['status'] in {'queued', 'waiting', 'running'}]
            latest_generation = next((run for run in reversed(card_runs) if run.body.get('origin') != 'upload'), None)
            if latest_generation and latest_generation.body['status'] == 'blocked':
                active_run_ids.append(latest_generation.id)
            image.save(destination)
            asset = Record(id=asset_id, kind='asset', project_id=project_id, body={
                'path': path, 'role': 'output', 'name': filename or card.body['title'], 'run_id': run_id,
            })
            run = Record(id=run_id, kind='run', project_id=project_id, body={
                'card_id': card_id, 'title': card.body['title'], 'snapshot': {},
                'status': 'completed', 'message': '', 'origin': 'upload',
                'active_run_ids_at_upload': active_run_ids,
                'outputs': [asset_id], 'selected': asset_id, 'parent_run_id': None,
                'series_id': last_run.body.get('series_id') if last_run else run_id,
            })
            preview_id = 'card-preview-' + card_id
            preview = s.get(Record, preview_id)
            preview_data = {'card_id': card_id, 'asset_id': asset_id}
            if preview:
                preview.body = preview_data
            else:
                s.add(Record(id=preview_id, kind='card_preview', project_id=project_id, body=preview_data))
            s.add_all([asset, run])
            deps.mark_edited(s, project_id)
        return {'asset_id': asset_id}
    except Exception:
        destination.unlink(missing_ok=True)
        raise


def generate_card_from_scratch(deps, id: str):
    with deps.session_factory() as s:
        card = get(s, id, 'card')
        return submit(s, card.project_id, [id], new_series=True)


def delete_card(deps, id: str):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r = get(s,id,'card')
        if linked_persistence._state(get(s, r.project_id, 'project')) is not None:
            raise HTTPException(409, 'Use the linked card endpoint for this character.')
        if any(c.body.get('parent_id') == id for c in records(s,'card',r.project_id)): raise ValueError('Disconnect dependent cards first.')
        deps.mark_edited(s, r.project_id)
        deps.archive_card(s, r)
    return {'ok': True}


def save_archived_card(deps, id: str, card_id: str, body: ArchivedCardActionIn | None = None):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        archived = next((row for row in records(s, 'archived_card', id)
                         if row.body.get('archived_card_id') == card_id), None)
        if archived is None: raise HTTPException(404, 'archived card not found')
        if linked_persistence._state(project) is not None:
            deps.check_linked_archived_card(s, project, archived, body)
            data = deps.card_data(archived)
            data['parent_id'] = None
            saved = Record(kind='saved_card', body={'card': data, 'connection_metadata': None})
            s.add(saved); s.flush()
            archived.body = {**archived.body, 'saved_source': {'saved_card_id': saved.id, 'revision': 1}}
            deps.mark_edited(s, id)
            return library.detail(saved)
        saved = deps.save_card_record(s, project, archived, False)
        s.flush()
        return library.detail(saved)


def restore_archived_card(deps, id: str, card_id: str, request: ArchivedCardActionIn | None = None):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        archived = next((row for row in records(s, 'archived_card', id)
                         if row.body.get('archived_card_id') == card_id), None)
        if archived is None: raise HTTPException(404, 'archived card not found')
        body = {key: value for key, value in archived.body.items()
                if key not in ('archived_card_id', 'archived_card_created', 'archived_at', 'archived_linked_parent')}
        if linked_persistence._state(project) is not None:
            view = deps.check_linked_archived_card(s, project, archived, request)
            if body.get('parent_id') and body['parent_id'] not in view.resolved.cards:
                if not request.disconnect_missing_parent:
                    raise HTTPException(409, 'The original parent is unavailable. Restore it first or confirm restoring without the connection.')
                body['parent_id'] = None
            if s.get(Record, card_id) is not None:
                raise HTTPException(409, 'This card identity is already in use.')
            created = datetime.fromisoformat(archived.body['archived_card_created'])
            s.add(Record(id=card_id, kind='card', project_id=id, body=body, created=created))
            s.delete(archived)
            s.flush()
            deps.validate_linked_descendants(s, id)
            deps.mark_edited(s, id)
            return {'ok': True}
        active = records(s, 'card', id)
        if body.get('parent_id') and not any(card.id == body['parent_id'] for card in active):
            if archived.body.get('archived_linked_parent') and (request is None or not request.disconnect_missing_parent):
                raise HTTPException(409, 'The original parent is unavailable. Restore it first or confirm restoring without the connection.')
            body['parent_id'] = None
        validate_graph([serialize(card) for card in active] + [{'id': card_id, **body}])
        created = datetime.fromisoformat(archived.body['archived_card_created'])
        s.add(Record(id=card_id, kind='card', project_id=id, body=body, created=created))
        s.delete(archived)
        deps.mark_edited(s, id)
        deps.validate_linked_descendants(s, id)
    return {'ok': True}


def permanently_delete_archived_card(deps, id: str, card_id: str):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        get(s, id, 'project')
        archived = next((row for row in records(s, 'archived_card', id)
                         if row.body.get('archived_card_id') == card_id), None)
        if archived is None: raise HTTPException(404, 'archived card not found')
        dependents = [row for row in records(s, 'archived_card', id)
                      if row.body.get('parent_id') == card_id]
        if dependents:
            raise HTTPException(409, 'Permanently delete or restore dependent archived cards first.')
        if any(run.body.get('card_id') == card_id and
               (run.body.get('status') in ACTIVE or run.body.get('worker_in_flight'))
               for run in records(s, 'run', id)):
            raise HTTPException(409, 'Finish or cancel active runs before permanently deleting this card.')
        s.delete(archived)
        deps.mark_edited(s, id)
    return {'ok': True}


def batch_tag_cards(deps, id: str, body: BatchTagIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        if linked_persistence._state(project) is not None:
            try:
                view = linked_persistence.read(s, id)
                if body.expected_version != view.version:
                    raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
                projected, identities = linked_persistence.project_cards(s, id, view)
                selected = set(body.card_ids)
                if not selected.issubset(projected.resolved.cards):
                    raise ValueError('All selected cards must belong to this character.')
                origins = {value: key for key, value in identities.items()}
                state = deepcopy(project.body['variant'])
                changed = False
                for card_id in selected:
                    tags = projected.resolved.cards[card_id].get('tags', [])
                    matches = [tag for tag in tags if tag.casefold() == body.tag.casefold()]
                    updated = tags + [body.tag] if body.action == 'add' and not matches else [tag for tag in tags if tag.casefold() != body.tag.casefold()] if body.action == 'remove' else tags
                    if len(updated) > 50: raise ValueError('A card cannot have more than 50 tags.')
                    if updated == tags: continue
                    origin = origins[card_id]
                    if origin == card_id:
                        card = get(s, origin, 'card')
                        card.body = {**card.body, 'tags': updated}
                    else:
                        entries = state['cards']['overrides'].setdefault(origin, {})
                        entries['tags'] = {'mode': 'override', 'value': updated}
                    changed = True
                if changed:
                    # Check the token before flushing local changes, then validate the entire family.
                    project.body = {**project.body, 'variant': state}
                    s.flush()
                    linked_persistence.read(s, id)
                    deps.validate_linked_descendants(s, id)
                    deps.mark_edited(s, id)
                return {'ok': True}
            except linked_persistence.LinkedConflict as exc:
                raise HTTPException(409, str(exc)) from exc
        cards, selected = deps.selected_cards(s, id, body.card_ids)
        changed = False
        for card in cards:
            if card.id not in selected: continue
            tags = card.body.get('tags', [])
            matches = [tag for tag in tags if tag.casefold() == body.tag.casefold()]
            updated = tags + [body.tag] if body.action == 'add' and not matches else [tag for tag in tags if tag.casefold() != body.tag.casefold()] if body.action == 'remove' else tags
            if len(updated) > 50: raise ValueError('A card cannot have more than 50 tags.')
            if updated != tags:
                card.body = {**card.body, 'tags': updated}
                changed = True
        if changed: deps.mark_edited(s, id)
    return {'ok': True}


def batch_delete_cards(deps, id: str, body: BatchCardsIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        if linked_persistence._state(project) is not None:
            cards, selected, origins, state = deps.linked_batch_selection(s, project, body.card_ids, body.expected_version)
            if any(card.id not in selected and card.body.get('parent_id') in selected for card in cards):
                raise ValueError('Disconnect dependent cards first, or select them too.')
            for card in cards:
                if card.id not in selected: continue
                origin = origins[card.id]
                if origin == card.id:
                    deps.archive_card(s, get(s, origin, 'card'))
                else:
                    state['cards']['hidden'].append(origin)
            deps.linked_batch_finish(s, project, state)
            return {'ok': True}
        cards, selected = deps.selected_cards(s, id, body.card_ids)
        if any(card.id not in selected and card.body.get('parent_id') in selected for card in cards):
            raise ValueError('Disconnect dependent cards first, or select them too.')
        for card in cards:
            if card.id in selected: deps.archive_card(s, card)
        deps.mark_edited(s, id)
    return {'ok': True}


def batch_edit_export_options(deps, id: str, body: BatchExportOptionsIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        if linked_persistence._state(project) is not None:
            cards, selected, origins, state = deps.linked_batch_selection(s, project, body.card_ids, body.expected_version)
            if body.base_versions is not None:
                if set(body.base_versions) != selected:
                    raise ValueError('Export settings draft does not match the selected cards.')
                for card in cards:
                    if card.id in selected: library.check_card(card, body.base_versions[card.id])
            options = body.export_options.model_dump() if body.export_options is not None else None
            changed = False
            for card in cards:
                if card.id in selected and card.body.get('export_options') != options:
                    deps.linked_batch_set(s, project, state, origins, card, 'export_options', options)
                    changed = True
            if changed: deps.linked_batch_finish(s, project, state)
            return {'ok': True}
        cards, selected = deps.selected_cards(s, id, body.card_ids)
        if body.base_versions is not None:
            if set(body.base_versions) != selected:
                raise ValueError('Export settings draft does not match the selected cards.')
            for card in cards:
                if card.id in selected:
                    library.check_card(card, body.base_versions[card.id])
        options = body.export_options.model_dump() if body.export_options is not None else None
        changed = False
        for card in cards:
            if card.id not in selected:
                continue
            if card.body.get('export_options') != options:
                card.body = {**card.body, 'export_options': options}
                changed = True
        if changed:
            deps.mark_edited(s, id)
    return {'ok': True}


