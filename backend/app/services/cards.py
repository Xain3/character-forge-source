"""Card editing, archive, and batch operations."""
from copy import deepcopy
from datetime import datetime
from uuid import uuid4

from fastapi import HTTPException

from .. import saved_cards as library
from ..db import Record, records, serialize
from ..domain import CardIn, CardEditIn, CardExportOptionsIn, ClearPreviewIn, MainImageIn, BatchTagIn, BatchCardsIn, BatchExportOptionsIn, validate_graph
from ..service import ACTIVE, get, submit

def create_card(deps, id: str, body: CardIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        get(s,id,'project'); data = body.model_dump(); deps.validate_preset_source(s, data.get('preset_source'))
        r = Record(id=uuid4().hex,kind='card',project_id=id,body=data)
        validate_graph([serialize(c) for c in records(s,'card',id)] + [{'id': r.id, **r.body}]); deps.mark_edited(s, id); s.add(r); s.flush(); return serialize(r)


def edit_card(deps, id: str, body: CardEditIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r = get(s,id,'card')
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
        r.body = data; return serialize(r)


def edit_card_export_options(deps, id: str, body: CardExportOptionsIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        card = get(s, id, 'card')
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


def generate_card_from_scratch(deps, id: str):
    with deps.session_factory() as s:
        card = get(s, id, 'card')
        return submit(s, card.project_id, [id], new_series=True)


def delete_card(deps, id: str):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r = get(s,id,'card')
        if any(c.body.get('parent_id') == id for c in records(s,'card',r.project_id)): raise ValueError('Disconnect dependent cards first.')
        deps.mark_edited(s, r.project_id)
        deps.archive_card(s, r)
    return {'ok': True}


def save_archived_card(deps, id: str, card_id: str):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        archived = next((row for row in records(s, 'archived_card', id)
                         if row.body.get('archived_card_id') == card_id), None)
        if archived is None: raise HTTPException(404, 'archived card not found')
        saved = deps.save_card_record(s, project, archived, False)
        s.flush()
        return library.detail(saved)


def restore_archived_card(deps, id: str, card_id: str):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        get(s, id, 'project')
        archived = next((row for row in records(s, 'archived_card', id)
                         if row.body.get('archived_card_id') == card_id), None)
        if archived is None: raise HTTPException(404, 'archived card not found')
        body = {key: value for key, value in archived.body.items()
                if key not in ('archived_card_id', 'archived_card_created', 'archived_at')}
        active = records(s, 'card', id)
        if body.get('parent_id') and not any(card.id == body['parent_id'] for card in active):
            body['parent_id'] = None
        validate_graph([serialize(card) for card in active] + [{'id': card_id, **body}])
        created = datetime.fromisoformat(archived.body['archived_card_created'])
        s.add(Record(id=card_id, kind='card', project_id=id, body=body, created=created))
        s.delete(archived)
        deps.mark_edited(s, id)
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


