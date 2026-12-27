"""Shared operations used by related feature services."""
from copy import deepcopy
from fastapi import HTTPException
from .. import saved_cards as library, linked_persistence
from ..db import Record
from ..domain import CardIn
from ..service import get

def character_summary(project):
    item = {'id': project.id, 'name': project.body['name']}
    if marker := project.body.get('marker'):
        item['marker'] = marker
    return item


def linked_dependents(s, project_id, item_id=None, kind=None):
    try:
        affected = []
        for child_id in linked_persistence.descendants(s, project_id):
            child = s.get(Record, child_id)
            if item_id is not None and not child.body.get('trashed_at'):
                # Even a hidden item can be named by a mask in the chain. Its
                # removal would make that persisted intent impossible to resolve.
                linked_persistence.read(s, child_id)
            item = character_summary(child)
            if child.body.get('trashed_at'):
                item['trashed'] = True
            affected.append(item)
        return affected
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def require_no_linked_dependents(s, project_id, item_id=None, kind=None):
    affected = linked_dependents(s, project_id, item_id, kind)
    if affected:
        names = ', '.join(item['name'] for item in affected)
        raise HTTPException(409, f'Linked characters depend on this item: {names}. Detach them first.')


def require_unlinked_card_operation(s, project_id):
    project = get(s, project_id, 'project')
    if linked_persistence._state(project) is not None:
        raise HTTPException(409, 'Use the linked card endpoints for this character.')


def validate_linked_descendants(s, project_id):
    try:
        s.flush()
        project = get(s, project_id, 'project')
        if linked_persistence._state(project) is not None:
            linked_persistence.read(s, project_id)
        for child_id in linked_persistence.descendants(s, project_id):
            linked_persistence.read(s, child_id)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, f'This change would invalidate a linked character: {exc}') from exc


def hide_restored_card_identity_collisions(s, project_id, card_id):
    """Keep local cards in place when a restored source origin would reuse their IDs."""
    try:
        descendants = linked_persistence.descendants(s, project_id)
        hidden_owners = []
        for owner in descendants:
            view = linked_persistence.read(s, owner)
            if card_id not in view.resolved.cards:
                continue
            projected_id = linked_persistence.projected_card_id(owner, card_id)
            collision = s.get(Record, projected_id)
            if collision is None or collision.kind != 'card' or collision.project_id != owner:
                continue
            project = get(s, owner, 'project')
            state = deepcopy(linked_persistence._state(project))
            if state is None:
                raise linked_persistence.LinkedConflict('A linked descendant is no longer linked.')
            if card_id not in state['cards']['hidden']:
                state['cards']['hidden'].append(card_id)
                project.body = {**project.body, 'variant': state}
                hidden_owners.append(owner)

        s.flush()
        for owner in descendants:
            view = linked_persistence.read(s, owner)
            linked_persistence.project_cards(s, owner, view)
        return hidden_owners
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, f'This change would invalidate a linked character: {exc}') from exc


def resolve_project_card(s, project_id, card_id):
    project = get(s, project_id, 'project')
    if linked_persistence._state(project) is None:
        card = get(s, card_id, 'card')
        if card.project_id != project_id: raise HTTPException(404, 'card not found')
        return card, None
    from types import SimpleNamespace

    try:
        view, _ = linked_persistence.project_cards(s, project_id, linked_persistence.read(s, project_id))
        if card_id not in view.resolved.cards: raise HTTPException(404, 'card not found')
        card = SimpleNamespace(id=card_id, project_id=project_id, body=view.resolved.cards[card_id])
        return card, view
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def require_project_card(s, project_id, card_id):
    resolve_project_card(s, project_id, card_id)

def check_linked_archived_card(s, project, archived, request):
    if request is None: raise HTTPException(409, 'Reload the linked character before updating this archived card.')
    try:
        view = linked_persistence.read(s, project.id)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    if request.expected_version != view.version:
        raise HTTPException(409, 'Linked character changed. Reload and try again.')
    library.check_card(archived, request.base_version)
    return view


def linked_batch_selection(s, project, ids, expected_version):
    """Resolve a batch once under the write lock; never mutate source records."""
    try:
        view = linked_persistence.read(s, project.id)
        if view.version != expected_version:
            raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
        projected, identities = linked_persistence.project_cards(s, project.id, view)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    selected = set(ids)
    if not selected.issubset(projected.resolved.cards):
        raise ValueError('All selected cards must belong to this character.')
    origins = {value: key for key, value in identities.items()}
    cards = [Record(id=card_id, kind='card', project_id=project.id, body=deepcopy(data),
                    created=get(s, origins[card_id], 'card').created)
             for card_id, data in projected.resolved.cards.items()]
    return cards, selected, origins, deepcopy(project.body['variant'])


def linked_batch_set(s, project, state, origins, card, field, value):
    origin = origins[card.id]
    if origin == card.id:
        row = get(s, origin, 'card')
        row.body = {**row.body, field: deepcopy(value)}
    else:
        entries = state['cards']['overrides'].setdefault(origin, {})
        entries[field] = {'mode': 'override', 'value': deepcopy(value)}
    card.body = {**card.body, field: deepcopy(value)}


def linked_batch_finish(mark_edited, s, project, state):
    project.body = {**project.body, 'variant': state}
    s.flush()
    validate_linked_descendants(s, project.id)
    mark_edited(s, project.id)


def linked_apply_content(s, project, state, origins, card, data):
    """Apply verified effective fields locally while retaining unchanged modes."""
    current = CardIn.model_validate({key: card.body[key] for key in CardIn.model_fields if key in card.body}).model_dump()
    for field in CardIn.model_fields:
        value = data[field]
        if value == current[field]: continue
        if field == 'parent_id' and value is not None:
            if value not in origins: raise ValueError('Choose a card in this character as the parent.')
            value = origins[value]
        linked_batch_set(s, project, state, origins, card, field, value)


def batch_connection(project, card, by_id, include_connection):
    parent = by_id.get(card.body.get('parent_id')) if include_connection else None
    if parent is None:
        return None
    return {'source_project_id': project.id, 'source_project_name': project.body['name'],
            'source_card_id': card.id, 'parent_card': {'id': parent.id, **library.without_values(deepcopy(parent.body))}}


def batch_save_linked_card(card_data, s, project, state, origins, card, by_id, include_connection):
    data = library.without_values(card_data(card))
    data['parent_id'] = None
    saved = Record(kind='saved_card', body={'card': data,
                   'connection_metadata': batch_connection(project, card, by_id, include_connection)})
    s.add(saved)
    s.flush()
    linked_batch_set(s, project, state, origins, card, 'saved_source', {'saved_card_id': saved.id, 'revision': 1})
    return saved
