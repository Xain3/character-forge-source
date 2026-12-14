"""Card set and preset-update operations."""
from copy import deepcopy
from contextlib import nullcontext
from uuid import uuid4
from fastapi import HTTPException
from .. import saved_cards as library, builtin_presets, preset_updates, linked_persistence
from ..db import Record, records, serialize
from ..domain import PresetUpdateIn, TemplateSavedCardsIn, TemplateDraftIn, TemplateUpdateIn, TemplateIn, TemplateApplyIn, validate_graph
from ..service import get
from .dependencies import EditDependencies
from . import card_support, linked_support, preset_sources, template_support

def card_templates(deps: EditDependencies):
    with deps.session_factory() as s:
        sources = {row.id: row for row in records(s, 'saved_card')}
        return [{'id': 'basic', 'name': 'Basic', 'builtin': True, 'card_count': len(builtin_presets.items())},
                *[{'id': t.id, 'name': t.body['name'], 'builtin': False, 'card_count': len(t.body['cards']),
                   'saved_card_changes': library.changed_count(t.body['cards'], sources)} for t in records(s, 'card_template')]]


def preview_preset_update(deps: EditDependencies, kind: str, id: str, card_id: str | None = None):
    with deps.session_factory() as s:
        row, card = template_support.preset_update_target(s, kind, id, card_id)
        return {**preset_updates.review(s, card), 'base_version': library.version(row.body), 'title': card['title']}


def apply_preset_update(deps: EditDependencies, kind: str, id: str, body: PresetUpdateIn, card_id: str | None = None):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        row, card = template_support.preset_update_target(s, kind, id, card_id)
        if library.version(row.body) != body.base_version:
            raise HTTPException(409, 'This card or its library changed. Review the update again.')
        source = card.get('preset_source') or {}
        guard = builtin_presets.read_guard() if source.get('preset_id', '').startswith('builtin:') else nullcontext()
        with guard:
            updated = preset_updates.apply(s, card, body.target_revision, body.selected, body.confirm_resets, body.preset_version)
            if kind == 'card':
                linked_support.require_unlinked_card_operation(s, row.project_id)
                row.body = updated
                deps.mark_edited(s, row.project_id)
                linked_support.validate_linked_descendants(s, row.project_id)
                result = serialize(row)
            elif kind == 'saved':
                library.append(row, updated, row.body.get('connection_metadata'))
                result = library.detail(row)
            else:
                cards = [updated if item['id'] == card_id else deepcopy(item) for item in row.body['cards']]
                validate_graph(cards)
                revisions = template_support.template_revisions(row)
                revision = {'revision': revisions[-1]['revision'] + 1, 'cards': deepcopy(cards)}
                revision_name = getattr(body, 'revision_name', None)
                if revision_name and revision_name.strip():
                    revision['name'] = revision_name.strip()
                revisions.append(revision)
                row.body = {**row.body, 'cards': cards, 'revisions': revisions}
                result = template_support.template_detail(deps.session_factory, row)
            # Keep the catalog lock until SQLite has committed the reviewed change.
            s.commit()
            return result


def get_card_template(deps: EditDependencies, id: str):
    with deps.session_factory() as s:
        detail = template_support.template_detail(deps.session_factory, None if id == 'basic' else get(s, id, 'card_template'))
        return detail


def save_template_cards(deps: EditDependencies, id: str, body: TemplateSavedCardsIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        detail = template_support.template_detail(deps.session_factory, None if id == 'basic' else get(s, id, 'card_template'))
        revision = next((item for item in detail['revisions'] if item['revision'] == body.revision), None)
        if revision is None: raise HTTPException(404, 'Card set revision not found.')
        selected = set(body.card_ids)
        if len(selected) != len(body.card_ids) or not selected.issubset({card['id'] for card in revision['cards']}):
            raise ValueError('Selected cards must be unique and belong to this card set revision.')
        saved = [Record(kind='saved_card', body={'card': library.content(card), 'connection_metadata': None})
                 for card in revision['cards'] if card['id'] in selected]
        s.add_all(saved); s.flush()
        return [library.detail(card) for card in saved]


def create_card_template_draft(deps: EditDependencies, body: TemplateDraftIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        cards = [card.model_dump(exclude_none=False) for card in body.cards]
        validate_graph(cards)
        template_support.materialize_template_saved_cards(s, cards, body.create_saved_card_ids)
        template_support.prepare_draft_character_cards(s, cards, body.character_card_ids)
        template_support.validate_template_sources(s, cards)
        template = Record(kind='card_template', body={'name': body.name, 'cards': cards,
                                                       'revisions': [{'revision': 1, 'cards': deepcopy(cards)}]})
        s.add(template); s.flush()
        return template_support.template_detail(deps.session_factory, template)


def update_card_template(deps: EditDependencies, id: str, body: TemplateUpdateIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        template = template_support.editable_template(s, id)
        revisions = template_support.template_revisions(template)
        if body.base_revision is not None and body.base_revision != revisions[-1]['revision']:
            raise HTTPException(409, 'Card set has changed. Reload it before saving.')
        cards = [card.model_dump(exclude_none=False) for card in body.cards]
        originals = {card['id']: card for card in template.body['cards']}
        for card in cards:
            if card['id'] in originals:
                original = originals[card['id']]
                trusted = None
                source, old_source = card.get('saved_source'), original.get('saved_source')
                if source and old_source and source['saved_card_id'] == old_source['saved_card_id']:
                    trusted = library.revision(get(s, source['saved_card_id'], 'saved_card'), source['revision'])['card']
                if card.get('preset_source') is not None and card['preset_source'] != original.get('preset_source') and body.base_revision is None:
                    raise HTTPException(409, 'Reload the card set before changing its preset revision.')
                preset_sources.retain_preset_source(card, original, trusted)
        validate_graph(cards)
        template_support.materialize_template_saved_cards(s, cards, body.create_saved_card_ids)
        template_support.prepare_draft_character_cards(s, cards, body.character_card_ids)
        template_support.validate_template_sources(s, cards)
        revision = {'revision': revisions[-1]['revision'] + 1, 'cards': deepcopy(cards)}
        if body.revision_name and body.revision_name.strip():
            revision['name'] = body.revision_name.strip()
        revisions.append(revision)
        template.body = {**template.body, 'name': body.name, 'cards': cards, 'revisions': revisions}
        return template_support.template_detail(deps.session_factory, template)


def restore_card_template_revision(deps: EditDependencies, id: str, revision: int):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        template = template_support.editable_template(s, id)
        revisions = template_support.template_revisions(template)
        restored = next((item for item in revisions if item['revision'] == revision), None)
        if restored is None: raise HTTPException(404, 'Card set revision not found.')
        cards = deepcopy(restored['cards'])
        validate_graph(cards)
        revisions.append({'revision': revisions[-1]['revision'] + 1, 'cards': deepcopy(cards)})
        template.body = {**template.body, 'cards': cards, 'revisions': revisions}
        return template_support.template_detail(deps.session_factory, template)


def create_card_template(deps: EditDependencies, body: TemplateIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        linked_support.require_unlinked_card_operation(s, body.project_id)
        cards = [serialize(c) for c in records(s, 'card', body.project_id)]
        if not cards: raise ValueError('Add at least one card before saving a card set.')
        validate_graph(cards)
        template_cards = [{'id': c.id, **card_support.card_data(c), **({'saved_source': deepcopy(c.body['saved_source'])} if c.body.get('saved_source') else {})} for c in records(s, 'card', body.project_id)]
        r = Record(kind='card_template', body={'name': body.name, 'cards': template_cards})
        s.add(r); s.flush()
        return {'id': r.id, 'name': body.name, 'builtin': False, 'card_count': len(template_cards), 'saved_card_changes': library.changed_count(template_cards, {r.id:r for r in records(s, 'saved_card')})}


def delete_card_template(deps: EditDependencies, id: str):
    with deps.session_factory.begin() as s: s.delete(template_support.editable_template(s, id))
    return {'ok': True}


def apply_card_template(deps: EditDependencies, id: str, template_id: str, body: TemplateApplyIn | None = None):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        linked_view = None
        if linked_persistence._state(project) is not None:
            try:
                linked_view = linked_persistence.read(s, id)
                if body is None or body.expected_version != linked_view.version:
                    raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
            except linked_persistence.LinkedConflict as exc:
                raise HTTPException(409, str(exc)) from exc
        if template_id == 'basic':
            detail = template_support.template_detail(deps.session_factory, None)
        else:
            detail = template_support.template_detail(deps.session_factory, get(s, template_id, 'card_template'))
        revision = detail['revision'] if body is None else body.revision
        selected_revision = next((item for item in detail['revisions'] if item['revision'] == revision), None)
        if selected_revision is None: raise HTTPException(404, 'Card set revision not found.')
        all_cards = selected_revision['cards']
        selected = {card['id'] for card in all_cards} if body is None else set(body.card_ids)
        if body is not None and (len(selected) != len(body.card_ids) or not selected.issubset({card['id'] for card in all_cards})):
            raise ValueError('Selected cards must be unique and belong to this card set revision.')
        cards = [card for card in all_cards if card['id'] in selected]
        ids = {card['id']: uuid4().hex for card in cards}
        new_cards = []
        for card in cards:
            data = {**library.content(card), 'parent_id': card.get('parent_id')}
            if card.get('saved_source'): data['saved_source'] = deepcopy(card['saved_source'])
            if data['parent_id']: data['parent_id'] = ids.get(data['parent_id'])
            data['provenance'] = {'template_id': template_id, 'revision': revision}
            new_cards.append(Record(id=ids[card['id']], kind='card', project_id=id, body=data))
        existing = ([{'id': key, **value} for key, value in linked_view.resolved.cards.items()] if linked_view is not None
                    else [serialize(c) for c in records(s, 'card', id)])
        validate_graph(existing + [{'id': c.id, **c.body} for c in new_cards])
        if new_cards: deps.mark_edited(s, id)
        s.add_all(new_cards); s.flush()
        linked_support.validate_linked_descendants(s, id)
        return [serialize(c) for c in new_cards]


