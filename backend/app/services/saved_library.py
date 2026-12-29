"""Saved-card revisions, batch saves, and card library operations."""
from copy import deepcopy
from datetime import datetime, timezone
from uuid import uuid4
from fastapi import Body, HTTPException
from .. import saved_cards as library, linked_persistence
from ..db import Record, records, serialize
from ..prompt_variables import values_for
from ..domain import SavedTagRemovalIn, SavedCardIn, BatchSaveCardsIn, BatchSaveReviewIn, BatchTemplateIn, SavedDraftIn, SavedRevisionIn, SavedRestoreIn, SavedAddIn, CardIn, validate_graph
from ..service import get
from .dependencies import EditDependencies
from . import card_support, linked_support, preset_sources

def _tag_catalog(cards):
    tags = {}
    for saved in cards:
        if saved.body.get('archived_at'):
            continue
        history = saved.body.get('revisions')
        revision = history[-1]['revision'] if history else 1
        for tag in saved.body['card'].get('tags', []):
            entry = tags.setdefault(tag.casefold(), {'tag': tag, 'expected_revisions': {}})
            entry['expected_revisions'][saved.id] = revision
    return tags


def saved_card_tags(deps: EditDependencies):
    with deps.session_factory() as s:
        return list(_tag_catalog(records(s, 'saved_card')).values())


def remove_saved_card_tag(deps: EditDependencies, body: SavedTagRemovalIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        cards = list(records(s, 'saved_card'))
        key = body.tag.casefold()
        entry = _tag_catalog(cards).get(key)
        if not entry or entry['expected_revisions'] != body.expected_revisions:
            raise HTTPException(409, 'Saved cards changed. Reopen Manage tags and try again.')
        for saved in cards:
            if saved.id in body.expected_revisions:
                card = saved.body['card']
                tags = [tag for tag in card['tags'] if tag.casefold() != key]
                library.append(saved, {**card, 'tags': tags}, saved.body.get('connection_metadata'))
        return list(_tag_catalog(cards).values())


def saved_cards(deps: EditDependencies, include_archived: bool = False):
    with deps.session_factory() as s:
        return [library.detail(card) for card in records(s, 'saved_card') if include_archived or not card.body.get('archived_at')]


def saved_card_detail(deps: EditDependencies, id: str):
    with deps.session_factory() as s: return library.detail(get(s, id, 'saved_card'))


def save_card(deps: EditDependencies, body: SavedCardIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        card = get(s, body.card_id, 'card')
        project = get(s, card.project_id, 'project')
        saved = card_support.save_card_record(deps.mark_edited, s, project, card, body.include_connection, body.title)
        s.flush()
        return library.detail(saved)


def batch_save_cards(deps: EditDependencies, id: str, body: BatchSaveCardsIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        if linked_persistence._state(project) is not None:
            cards, selected, origins, state = linked_support.linked_batch_selection(s, project, body.card_ids, body.expected_version)
            by_id = {card.id: card for card in cards}
            saved = [linked_support.batch_save_linked_card(card_support.card_data, s, project, state, origins, card, by_id, body.include_connection)
                     for card in cards if card.id in selected]
            linked_support.linked_batch_finish(deps.mark_edited, s, project, state)
            return [serialize(card) for card in saved]
        cards, selected = card_support.selected_cards(s, id, body.card_ids)
        saved = [card_support.save_card_record(deps.mark_edited, s, project, card, body.include_connection) for card in cards if card.id in selected]
        s.flush()
        return [serialize(card) for card in saved]


def batch_save_review(deps: EditDependencies, id: str, body: BatchSaveReviewIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        ids = [decision.card_id for decision in body.decisions]
        if len(set(ids)) != len(ids): raise ValueError('Each card must appear only once.')
        project = get(s, id, 'project')
        linked = linked_persistence._state(project) is not None
        if linked:
            cards, selected, origins, state = linked_support.linked_batch_selection(s, project, ids, body.expected_version)
        else:
            cards, selected = card_support.selected_cards(s, id, ids)
        by_id = {card.id: card for card in cards if card.id in selected}
        all_by_id = {card.id: card for card in cards}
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
                if linked:
                    linked_support.batch_save_linked_card(card_support.card_data, s, project, state, origins, card, all_by_id, body.include_connection)
                else:
                    card_support.save_card_record(deps.mark_edited, s, project, card, body.include_connection)
            elif decision.action == 'revision':
                saved = sources[card.body['saved_source']['saved_card_id']]
                if linked:
                    connection = linked_support.batch_connection(project, card, all_by_id, body.include_connection)
                else:
                    draft = SavedDraftIn(card=CardIn.model_validate(card_support.card_data(card)), include_connection=body.include_connection)
                    connection = card_support.saved_connection(s, draft, card)
                number = library.append(saved, card.body, connection)
                if linked:
                    linked_support.linked_batch_set(s, project, state, origins, card, 'saved_source', {'saved_card_id': saved.id, 'revision': number})
                else:
                    card.body = {**card.body, 'saved_source': {'saved_card_id': saved.id, 'revision': number}}
                    deps.mark_edited(s, id)
        if linked and counts['new'] + counts['revision']:
            linked_support.linked_batch_finish(deps.mark_edited, s, project, state)
        return counts


def batch_save_template(deps: EditDependencies, id: str, body: BatchTemplateIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        linked = linked_persistence._state(project) is not None
        if linked:
            cards, selected, origins, state = linked_support.linked_batch_selection(s, project, body.card_ids, body.expected_version)
        else:
            cards, selected = card_support.selected_cards(s, id, body.card_ids)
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
            data = library.without_values(card_support.card_data(card))
            external_parent = data['parent_id'] and data['parent_id'] not in selected
            if external_parent and body.parent_policy == 'require_selected':
                raise ValueError('A selected card has an unselected parent. Choose how to handle it.')
            if external_parent: data['parent_id'] = None
            if linked:
                linked_support.batch_save_linked_card(card_support.card_data, s, project, state, origins, card, by_id, bool(data['parent_id']))
            else:
                card_support.save_card_record(deps.mark_edited, s, project, card, bool(data['parent_id']))
            template_cards.append({'id': card.id, **data, 'saved_source': deepcopy(card.body['saved_source'])})
        validate_graph(template_cards)
        template = Record(kind='card_template', body={'name': body.name, 'cards': template_cards})
        s.add(template); s.flush()
        if linked: linked_support.linked_batch_finish(deps.mark_edited, s, project, state)
        return {'id': template.id, 'name': body.name, 'builtin': False, 'card_count': len(template_cards)}


def save_card_draft(deps: EditDependencies, body: SavedDraftIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        if body.project_id is not None:
            if not body.card_id: raise ValueError('Choose a card in this character.')
            project = get(s, body.project_id, 'project')
            if linked_persistence._state(project) is None: raise HTTPException(409, 'Character is not linked.')
            cards, _, origins, state = linked_support.linked_batch_selection(s, project, [body.card_id], body.expected_version)
            card = next(card for card in cards if card.id == body.card_id)
            library.check_card(card, body.base_card_version)
            data = body.card.model_dump()
            if data['parent_id'] != card.body.get('parent_id'):
                raise ValueError('Saved-card editing must preserve the card connection.')
            preset_sources.retain_preset_source(data, card.body)
            saved_data = {**data, 'title': body.saved_title or data['title']}
            saved = Record(kind='saved_card', body={'card': library.content(saved_data),
                           'connection_metadata': linked_support.batch_connection(project, card, {item.id: item for item in cards}, body.include_connection)})
            s.add(saved); s.flush()
            linked_support.linked_apply_content(s, project, state, origins, card, data)
            linked_support.linked_batch_set(s, project, state, origins, card, 'saved_source', {'saved_card_id': saved.id, 'revision': 1})
            linked_support.linked_batch_finish(deps.mark_edited, s, project, state)
            return library.detail(saved)
        card = card_support.saved_draft_card(s, body)
        data = body.card.model_dump()
        if card: preset_sources.retain_preset_source(data, card.body)
        else: preset_sources.validate_preset_source(s, data.get('preset_source'), allow_archived=True)
        saved = Record(kind='saved_card', body={'card': library.content(data),
                       'connection_metadata': card_support.saved_connection(s, body, card)})
        s.add(saved); s.flush()
        card_support.link_saved_draft(deps.mark_edited, s, card, body, saved, 1)
        return library.detail(saved)


def save_card_revision(deps: EditDependencies, id: str, body: SavedRevisionIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        saved = get(s, id, 'saved_card')
        if saved.body.get('archived_at'): raise HTTPException(409, 'Restore the archived saved card before saving a revision.')
        library.check_base(saved, body.base_revision)
        original = library.revision(saved, body.source_revision)
        if body.project_id is not None:
            if not body.card_id: raise ValueError('Choose a card in this character.')
            project = get(s, body.project_id, 'project')
            if linked_persistence._state(project) is None: raise HTTPException(409, 'Character is not linked.')
            cards, _, origins, state = linked_support.linked_batch_selection(s, project, [body.card_id], body.expected_version)
            card = next(card for card in cards if card.id == body.card_id)
            library.check_card(card, body.base_card_version)
            source = card.body.get('saved_source') or {}
            if source.get('saved_card_id') != id: raise HTTPException(409, 'The card source has changed. Reopen it before saving.')
            stale = body.source_revision != body.base_revision or source.get('revision') != body.base_revision
            if stale and not body.allow_stale: raise HTTPException(409, 'Confirm saving an older copy as the latest revision.')
            data = body.card.model_dump()
            if data['parent_id'] != card.body.get('parent_id'):
                raise ValueError('Saved-card editing must preserve the card connection.')
            preset_sources.retain_preset_source(data, original['card'], card.body)
            if not stale and library.content(data) == library.content(saved.body['card']):
                raise ValueError('This copy already matches the latest saved revision.')
            connection = linked_support.batch_connection(project, card, {item.id: item for item in cards}, body.include_connection)
            revision_name = body.revision_name or body.name
            number = library.append(saved, data, connection, revision_name)
            linked_support.linked_apply_content(s, project, state, origins, card, data)
            linked_support.linked_batch_set(s, project, state, origins, card, 'saved_source', {'saved_card_id': id, 'revision': number})
            linked_support.linked_batch_finish(deps.mark_edited, s, project, state)
            return library.detail(saved)
        card = card_support.saved_draft_card(s, body)
        if card and card.body.get('saved_source', {}).get('saved_card_id') != id:
            raise HTTPException(409, 'The card source has changed. Reopen it before saving.')
        stale = body.source_revision != body.base_revision or (card and card.body['saved_source']['revision'] != body.base_revision)
        if stale and not body.allow_stale: raise HTTPException(409, 'Confirm saving an older copy as the latest revision.')
        data = library.content(body.card.model_dump())
        preset_sources.retain_preset_source(data, original['card'], card.body if card else None)
        if not stale and data == library.content(saved.body['card']): raise ValueError('This copy already matches the latest saved revision.')
        connection = card_support.saved_connection(s, body, card)
        if not card and not body.card.parent_id and body.include_connection:
            connection = library.revision(saved, body.source_revision).get('connection_metadata')
        revision_name = body.revision_name or body.name
        number = library.append(saved, data, connection, revision_name)
        card_support.link_saved_draft(deps.mark_edited, s, card, body, saved, number, original['card'])
        return library.detail(saved)


def restore_saved_revision(deps: EditDependencies, id: str, revision: int, body: SavedRestoreIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        saved = get(s, id, 'saved_card')
        if saved.body.get('archived_at'): raise HTTPException(409, 'Restore the archived saved card first.')
        library.check_base(saved, body.base_revision)
        item = library.revision(saved, revision)
        library.append(saved, item['card'], item.get('connection_metadata'))
        return library.detail(saved)


def delete_saved_card(deps: EditDependencies, id: str):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        saved = get(s, id, 'saved_card')
        saved.body = {**saved.body, 'archived_at': datetime.now(timezone.utc).isoformat()}
    return {'ok': True}


def restore_saved_card(deps: EditDependencies, id: str):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        saved = get(s, id, 'saved_card')
        saved.body = {k: v for k, v in saved.body.items() if k != 'archived_at'}
        return library.detail(saved)


def add_saved_card(deps: EditDependencies, id: str, saved_id: str, body: SavedAddIn = Body(default_factory=SavedAddIn)):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        linked_view = None
        if linked_persistence._state(project) is not None:
            try:
                linked_view = linked_persistence.read(s, id)
                if body.expected_version != linked_view.version:
                    raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
            except linked_persistence.LinkedConflict as exc:
                raise HTTPException(409, str(exc)) from exc
        saved = get(s, saved_id, 'saved_card')
        if saved.body.get('archived_at'): raise HTTPException(404, 'Restore the archived saved card before adding copies.')
        number = body.revision or library.revisions(saved)[-1]['revision']
        data = library.content(library.revision(saved, number)['card'])
        data['prompt_values'] = values_for(data['prompt'], body.prompt_values)
        data['saved_source'] = {'saved_card_id': saved.id, 'revision': number}
        card = Record(id=uuid4().hex, kind='card', project_id=id, body=data)
        existing = ([{'id': key, **value} for key, value in linked_view.resolved.cards.items()] if linked_view is not None
                    else [serialize(c) for c in records(s, 'card', id)])
        validate_graph(existing + [{'id': card.id, **data}])
        deps.mark_edited(s, id)
        s.add(card); s.flush()
        linked_support.validate_linked_descendants(s, id)
        return serialize(card)


