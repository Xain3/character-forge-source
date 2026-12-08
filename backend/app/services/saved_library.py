"""Saved-card revisions, batch saves, and card library operations."""
from copy import deepcopy
from datetime import datetime, timezone
from uuid import uuid4
from fastapi import Body, HTTPException
from .. import saved_cards as library
from ..db import Record, records, serialize
from ..domain import SavedCardIn, BatchSaveCardsIn, BatchSaveReviewIn, BatchTemplateIn, SavedDraftIn, SavedRevisionIn, SavedRestoreIn, SavedAddIn, CardIn, validate_graph
from ..service import get

def saved_cards(deps, include_archived: bool = False):
    with deps.session_factory() as s:
        return [library.detail(card) for card in records(s, 'saved_card') if include_archived or not card.body.get('archived_at')]


def saved_card_detail(deps, id: str):
    with deps.session_factory() as s: return library.detail(get(s, id, 'saved_card'))


def save_card(deps, body: SavedCardIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        card = get(s, body.card_id, 'card')
        project = get(s, card.project_id, 'project')
        saved = deps.save_card_record(s, project, card, body.include_connection, body.title)
        s.flush()
        return library.detail(saved)


def batch_save_cards(deps, id: str, body: BatchSaveCardsIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        cards, selected = deps.selected_cards(s, id, body.card_ids)
        project = get(s, id, 'project')
        saved = [deps.save_card_record(s, project, card, body.include_connection) for card in cards if card.id in selected]
        s.flush()
        return [serialize(card) for card in saved]


def batch_save_review(deps, id: str, body: BatchSaveReviewIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        ids = [decision.card_id for decision in body.decisions]
        if len(set(ids)) != len(ids): raise ValueError('Each card must appear only once.')
        cards, selected = deps.selected_cards(s, id, ids)
        project = get(s, id, 'project')
        by_id = {card.id: card for card in cards if card.id in selected}
        sources = {row.id: row for row in records(s, 'saved_card')}
        revising = set()
        for decision in body.decisions:
            card = by_id[decision.card_id]
            library.check_card(card, decision.base_card_version)
            source = card.body.get('saved_source')
            if source != (decision.source.model_dump() if decision.source else None):
                raise HTTPException(409, 'A card source changed. Reopen the review and try again.')
            saved = sources.get(source['saved_card_id']) if source else None
            latest = library.revisions(saved)[-1]['revision'] if saved else None
            if latest != decision.latest_revision:
                raise HTTPException(409, 'A saved card changed. Reopen the review and try again.')
            if saved and bool(saved.body.get('archived_at')) != decision.source_archived:
                raise HTTPException(409, 'A saved card archive status changed. Reopen the review and try again.')
            if decision.action != 'revision': continue
            if not saved or saved.body.get('archived_at'):
                raise HTTPException(409, 'The saved card is missing or archived. Reopen the review.')
            library.revision(saved, source['revision'])
            if saved.id in revising: raise ValueError('Only one selected card can revise the same saved card.')
            revising.add(saved.id)
            stale = source['revision'] != latest
            if stale and not decision.allow_stale: raise HTTPException(409, 'Confirm saving an older copy as the latest revision.')
            if not stale and library.content(card.body) == library.content(saved.body['card']):
                raise ValueError('This copy already matches the latest saved revision.')
        counts = {'new': 0, 'revision': 0, 'skip': 0}
        for decision in body.decisions:
            card = by_id[decision.card_id]
            counts[decision.action] += 1
            if decision.action == 'new':
                deps.save_card_record(s, project, card, body.include_connection)
            elif decision.action == 'revision':
                saved = sources[card.body['saved_source']['saved_card_id']]
                draft = SavedDraftIn(card=CardIn.model_validate(deps.card_data(card)), include_connection=body.include_connection)
                connection = deps.saved_connection(s, draft, card)
                number = library.append(saved, card.body, connection)
                card.body = {**card.body, 'saved_source': {'saved_card_id': saved.id, 'revision': number}}
                deps.mark_edited(s, id)
        return counts


def batch_save_template(deps, id: str, body: BatchTemplateIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        cards, selected = deps.selected_cards(s, id, body.card_ids)
        project = get(s, id, 'project')
        by_id = {card.id: card for card in cards}
        validate_graph([serialize(card) for card in cards])
        if body.parent_policy == 'include':
            pending = list(selected)
            while pending:
                parent = by_id[pending.pop()].body.get('parent_id')
                if parent and parent not in selected:
                    selected.add(parent)
                    pending.append(parent)
        template_cards = []
        for card in cards:
            if card.id not in selected: continue
            data = deps.card_data(card)
            external_parent = data['parent_id'] and data['parent_id'] not in selected
            if external_parent and body.parent_policy == 'require_selected':
                raise ValueError('A selected card has an unselected parent. Choose how to handle it.')
            if external_parent: data['parent_id'] = None
            deps.save_card_record(s, project, card, bool(data['parent_id']))
            template_cards.append({'id': card.id, **data, 'saved_source': deepcopy(card.body['saved_source'])})
        validate_graph(template_cards)
        template = Record(kind='card_template', body={'name': body.name, 'cards': template_cards})
        s.add(template); s.flush()
        return {'id': template.id, 'name': body.name, 'builtin': False, 'card_count': len(template_cards)}


def save_card_draft(deps, body: SavedDraftIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        card = deps.saved_draft_card(s, body)
        data = body.card.model_dump()
        if card: deps.retain_preset_source(data, card.body)
        else: deps.validate_preset_source(s, data.get('preset_source'), allow_archived=True)
        saved = Record(kind='saved_card', body={'card': library.content(data),
                       'connection_metadata': deps.saved_connection(s, body, card)})
        s.add(saved); s.flush()
        deps.link_saved_draft(s, card, body, saved, 1)
        return library.detail(saved)


def save_card_revision(deps, id: str, body: SavedRevisionIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        saved = get(s, id, 'saved_card')
        if saved.body.get('archived_at'): raise HTTPException(409, 'Restore the archived saved card before saving a revision.')
        library.check_base(saved, body.base_revision)
        original = library.revision(saved, body.source_revision)
        card = deps.saved_draft_card(s, body)
        if card and card.body.get('saved_source', {}).get('saved_card_id') != id:
            raise HTTPException(409, 'The card source has changed. Reopen it before saving.')
        stale = body.source_revision != body.base_revision or (card and card.body['saved_source']['revision'] != body.base_revision)
        if stale and not body.allow_stale: raise HTTPException(409, 'Confirm saving an older copy as the latest revision.')
        data = library.content(body.card.model_dump())
        deps.retain_preset_source(data, original['card'], card.body if card else None)
        if not stale and data == library.content(saved.body['card']): raise ValueError('This copy already matches the latest saved revision.')
        connection = deps.saved_connection(s, body, card)
        if not card and not body.card.parent_id and body.include_connection:
            connection = library.revision(saved, body.source_revision).get('connection_metadata')
        number = library.append(saved, data, connection)
        deps.link_saved_draft(s, card, body, saved, number, original['card'])
        return library.detail(saved)


def restore_saved_revision(deps, id: str, revision: int, body: SavedRestoreIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        saved = get(s, id, 'saved_card')
        if saved.body.get('archived_at'): raise HTTPException(409, 'Restore the archived saved card first.')
        library.check_base(saved, body.base_revision)
        item = library.revision(saved, revision)
        library.append(saved, item['card'], item.get('connection_metadata'))
        return library.detail(saved)


def delete_saved_card(deps, id: str):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        saved = get(s, id, 'saved_card')
        saved.body = {**saved.body, 'archived_at': datetime.now(timezone.utc).isoformat()}
    return {'ok': True}


def restore_saved_card(deps, id: str):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        saved = get(s, id, 'saved_card')
        saved.body = {k: v for k, v in saved.body.items() if k != 'archived_at'}
        return library.detail(saved)


def add_saved_card(deps, id: str, saved_id: str, body: SavedAddIn = Body(default_factory=SavedAddIn)):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        get(s, id, 'project')
        saved = get(s, saved_id, 'saved_card')
        if saved.body.get('archived_at'): raise HTTPException(404, 'Restore the archived saved card before adding copies.')
        number = body.revision or library.revisions(saved)[-1]['revision']
        data = library.content(library.revision(saved, number)['card'])
        data['saved_source'] = {'saved_card_id': saved.id, 'revision': number}
        card = Record(id=uuid4().hex, kind='card', project_id=id, body=data)
        validate_graph([serialize(c) for c in records(s, 'card', id)] + [{'id': card.id, **data}])
        deps.mark_edited(s, id)
        s.add(card); s.flush()
        return serialize(card)


