"""Shared operations used by related feature services."""
from datetime import datetime, timezone
from .. import saved_cards as library
from ..db import Record, records, serialize
from ..domain import CardIn, validate_graph
from ..service import get

def archive_card(s, card):
    s.add(Record(kind='archived_card', project_id=card.project_id,
                 body={**card.body, 'archived_card_id': card.id,
                       'archived_card_created': card.created.isoformat(),
                       'archived_at': datetime.now(timezone.utc).isoformat()}))
    s.delete(card)


def selected_cards(s, project_id, ids):
    get(s, project_id, 'project')
    cards = records(s, 'card', project_id)
    selected = set(ids)
    if not selected.issubset({card.id for card in cards}):
        raise ValueError('All selected cards must belong to this character.')
    return cards, selected


def card_data(card):
    return CardIn.model_validate({k: v for k, v in card.body.items() if k in CardIn.model_fields}).model_dump()


def save_card_record(mark_edited, card_data, s, project, card, include_connection, title=None):
    data = card_data(card)
    if title is not None: data['title'] = title
    connection = None
    if include_connection and data['parent_id']:
        parent = get(s, data['parent_id'], 'card')
        if parent.project_id != card.project_id:
            raise ValueError('Parent card must belong to this project.')
        connection = {'source_project_id': project.id, 'source_project_name': project.body['name'],
                      'source_card_id': card.id, 'parent_card': serialize(parent)}
    data['parent_id'] = None
    saved = Record(kind='saved_card', body={'card': data, 'connection_metadata': connection})
    s.add(saved); s.flush()
    card.body = {**card.body, 'saved_source': {'saved_card_id': saved.id, 'revision': 1}}
    mark_edited(s, card.project_id)
    return saved


def saved_draft_card(s, body):
    if not body.card_id: return None
    card = get(s, body.card_id, 'card')
    library.check_card(card, body.base_card_version)
    if body.card.parent_id != card.body.get('parent_id'):
        raise ValueError('Saved-card editing must preserve the card connection.')
    return card


def saved_connection(s, body, card):
    if not body.include_connection or not body.card.parent_id: return None
    if card:
        parent = get(s, body.card.parent_id, 'card')
        project = get(s, card.project_id, 'project')
        if parent.project_id != card.project_id: raise ValueError('Parent card must belong to this project.')
        return {'source_project_id': project.id, 'source_project_name': project.body['name'],
                'source_card_id': card.id, 'parent_card': serialize(parent)}
    # Template-local IDs are informational, never looked up as project cards.
    return {'parent_card': {'id': body.card.parent_id, 'title': body.parent_title or body.card.parent_id}}


def link_saved_draft(mark_edited, retain_preset_source, s, card, body, saved, number, trusted=None):
    if card:
        content = body.card.model_dump()
        retain_preset_source(content, card.body, trusted)
        data = {**card.body, **content, 'saved_source': {'saved_card_id': saved.id, 'revision': number}}
        validate_graph([{'id': c.id, **(data if c.id == card.id else c.body)} for c in records(s, 'card', card.project_id)])
        card.body = data
        mark_edited(s, card.project_id)


