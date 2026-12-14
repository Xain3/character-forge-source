"""Transactional storage adapter for the linked-variant resolution model.

HTTP routes use this adapter for linked reads and mutations. Callers must
acquire a SQLite write lock before using mutation functions.
"""
from copy import deepcopy
from dataclasses import dataclass
from contextlib import contextmanager
from contextvars import ContextVar
import hashlib
import json
from uuid import NAMESPACE_URL, uuid4, uuid5

from sqlalchemy.orm import Session as DBSession

from .db import Record, records
from .domain import CardIn, SavedSource, validate_graph
from .linked_resolution import Resolved, ResolutionError, freeze, resolve
from .reference_limits import get_reference_limits

SCHEMA_VERSION = 1
REFERENCE_ROLES = frozenset({'source', 'character', 'style', 'frame'})
FIELD_NAMES = frozenset({'instructions'})
CARD_FIELDS = frozenset({'title', 'prompt', 'provider', 'parameters', 'workflow_id', 'parent_id',
                         'model_override', 'tags', 'export_options', 'preset_source'})
CARD_LAYER_FIELDS = CARD_FIELDS | {'saved_source'}


class LinkedConflict(ValueError):
    """The saved state or the caller's version is no longer usable."""


@dataclass(frozen=True)
class LinkedView:
    resolved: Resolved
    version: str


_allow_trashed = ContextVar('linked_allow_trashed', default=False)


@contextmanager
def include_trashed():
    """Resolve stored trashed descendants during a reviewed lifecycle operation."""
    token = _allow_trashed.set(True)
    try:
        yield
    finally:
        _allow_trashed.reset(token)


def _project(s: DBSession, project_id: str) -> Record:
    row = s.get(Record, project_id, populate_existing=True)
    if row is None or row.kind != 'project' or (row.body.get('trashed_at') and not _allow_trashed.get()):
        raise LinkedConflict(f'Linked character unavailable: {project_id}')
    return row


def _state(row: Record) -> dict | None:
    variant = row.body.get('variant')
    if not isinstance(variant, dict) or variant.get('mode') != 'linked':
        return None
    if variant.get('schema') != SCHEMA_VERSION or not isinstance(variant.get('parent_id'), str) or not variant['parent_id']:
        raise LinkedConflict('Invalid linked character metadata.')
    return variant


def _entries(entries, allowed):
    if not isinstance(entries, dict) or not set(entries).issubset(allowed):
        raise LinkedConflict('Invalid linked field entries.')
    for value in entries.values():
        if not isinstance(value, dict) or set(value) != {'mode', 'value'} or value['mode'] not in ('override', 'frozen'):
            raise LinkedConflict('Invalid linked field entry.')


def _layer(layer, allowed_fields):
    if not isinstance(layer, dict) or set(layer) != {'hidden', 'overrides'}:
        raise LinkedConflict('Invalid linked item layer.')
    hidden, overrides = layer['hidden'], layer['overrides']
    if not isinstance(hidden, list) or not all(isinstance(item, str) and item for item in hidden) or len(set(hidden)) != len(hidden):
        raise LinkedConflict('Invalid hidden item identities.')
    if not isinstance(overrides, dict) or any(not isinstance(key, str) or not key for key in overrides):
        raise LinkedConflict('Invalid item overrides.')
    for entries in overrides.values():
        _entries(entries, allowed_fields)


def _validate_state(state):
    if not isinstance(state, dict) or set(state) != {'mode', 'parent_id', 'schema', 'fields', 'cards', 'references'}:
        raise LinkedConflict('Invalid linked character metadata.')
    _entries(state['fields'], FIELD_NAMES)
    if 'instructions' in state['fields'] and not isinstance(state['fields']['instructions']['value'], str):
        raise LinkedConflict('Instructions must be text.')
    _layer(state['cards'], CARD_LAYER_FIELDS)
    for entries in state['cards']['overrides'].values():
        if 'saved_source' in entries and entries['saved_source']['value'] is not None:
            try:
                SavedSource.model_validate(entries['saved_source']['value'])
            except ValueError as exc:
                raise LinkedConflict('Invalid saved-card link.') from exc
    # Reference bytes and roles cannot be changed through generic field edits.
    _layer(state['references'], frozenset())


def _read_chain(s: DBSession, project_id: str):
    chain = {}
    seen = set()
    while project_id is not None:
        if project_id in seen:
            raise LinkedConflict('Linked character cycle.')
        seen.add(project_id)
        project = _project(s, project_id)
        state = _state(project)
        cards = {row.id: deepcopy(row.body) for row in records(s, 'card', project_id)}
        refs = {row.id: deepcopy(row.body) for row in records(s, 'asset', project_id)
                if row.body.get('role') in REFERENCE_ROLES}
        if state is None:
            chain[project_id] = {'fields': {'instructions': project.body.get('instructions', '')},
                                 'cards': cards, 'references': refs}
            project_id = None
        else:
            _validate_state(state)
            chain[project_id] = {
                'parent_id': state['parent_id'], 'field_entries': deepcopy(state['fields']),
                'cards_layer': {**deepcopy(state['cards']), 'local': cards},
                'references_layer': {**deepcopy(state['references']), 'local': refs},
            }
            project_id = state['parent_id']
    return chain


def reference_card_origins(resolved: Resolved, *, additional_card_origins=()) -> dict[str, str | None]:
    """Translate projected card IDs, including known hidden cards during remapping."""
    card_origins = set(resolved.cards).union(additional_card_origins)
    projected_origins = {}
    scopes = {}
    for ref_id, reference in resolved.references.items():
        card_id = reference.get('card_id')
        if isinstance(card_id, str) and card_id not in resolved.cards:
            owner = resolved.provenance['references'][ref_id]['owner']
            if owner not in projected_origins:
                projected_origins[owner] = {
                    projected_card_id(owner, origin): origin for origin in card_origins
                }
            card_id = projected_origins[owner].get(card_id, card_id)
        scopes[ref_id] = card_id
    return scopes


def _card_provider_reference_limit(s: DBSession, card, role):
    if card.get('provider') == 'comfyui' and card.get('workflow_id'):
        workflow = s.get(Record, card['workflow_id'])
        mappings = workflow.body.get('mappings', {}) if workflow and workflow.kind == 'workflow' else {}
        if role == 'character':
            provider_limit = 0
            for index in range(1, 4):
                if not mappings.get(f'character{index}'):
                    break
                provider_limit += 1
        else:
            provider_limit = 1 if mappings.get(role) else 0
    elif card.get('provider') == 'openai':
        provider_limit = 3 if role == 'character' else 1
    else:
        provider_limit = None
    return provider_limit


def _card_reference_limit(s: DBSession, card, role, configured_limit):
    provider_limit = _card_provider_reference_limit(s, card, role)
    if configured_limit is None:
        return provider_limit
    return min(configured_limit, provider_limit) if provider_limit is not None else configured_limit


def validate_reference_limits(s: DBSession, result: Resolved) -> None:
    """Validate effective references using the same scopes as linked reads."""
    references_by_scope = {None: []}
    for ref_id, card_id in reference_card_origins(result).items():
        if card_id is not None and (not isinstance(card_id, str) or card_id not in result.cards):
            continue
        references_by_scope.setdefault(card_id, []).append(result.references[ref_id])
    for card_id in result.cards:
        references_by_scope.setdefault(card_id, [])

    limits = get_reference_limits()
    for card_id, references in references_by_scope.items():
        counts = {role: sum(ref.get('role') == role for ref in references)
                  for role in ('source', 'style', 'character')}
        if card_id is not None:
            card = result.cards.get(card_id, {})
            for role in counts:
                provider_limit = _card_provider_reference_limit(s, card, role)
                effective_limit = _card_reference_limit(s, card, role, limits[role])
                # Singleton card references replace the project-wide
                # reference for that card. Larger character limits remain
                # additive so projects can share a base character reference.
                if counts[role] == 0 or (role == 'character' and effective_limit != 1):
                    counts[role] += sum(ref.get('role') == role for ref in references_by_scope[None])
                if effective_limit is not None and counts[role] > effective_limit:
                    if provider_limit == 0:
                        raise LinkedConflict(
                            f"The workflow for {card.get('title', 'this card')!r} has no mapping for {role}."
                        )
                    if card.get('provider') == 'comfyui' and provider_limit is not None and counts[role] > provider_limit:
                        raise LinkedConflict(
                            f"The workflow for {card.get('title', 'this card')!r} supports at most {provider_limit} {role} references."
                        )
                    raise LinkedConflict('Effective references exceed the configured reference limits for this card or workflow.')
        if (any(limits[role] is not None and counts[role] > limits[role] for role in counts)
                or limits['total'] is not None and sum(counts.values()) > limits['total']):
            raise LinkedConflict('Effective references exceed the configured reference limits.')


def read(s: DBSession, project_id: str) -> LinkedView:
    """Read a chain and version; callers must begin a transaction before reading."""
    chain = _read_chain(s, project_id)
    try:
        result = resolve(project_id, chain)
        validate_graph([{**value, 'id': key} for key, value in result.cards.items()])
        for value in result.cards.values():
            CardIn.model_validate({key: value[key] for key in CARD_FIELDS if key in value})
        validate_reference_limits(s, result)
    except (ResolutionError, ValueError) as exc:
        raise LinkedConflict(str(exc)) from exc
    # Item order affects the effective card and reference order. JSON key sorting
    # canonicalizes dictionaries, so include each ordered identity list explicitly.
    ordering = {key: {'cards': list(node.get('cards', node.get('cards_layer', {}).get('local', {}))),
                      'references': list(node.get('references', node.get('references_layer', {}).get('local', {})))}
                for key, node in chain.items()}
    token = hashlib.sha256(json.dumps([chain, ordering], sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()
    return LinkedView(result, token)


def projected_card_id(project_id: str, origin_id: str) -> str:
    """Stable per-character identity for an inherited card."""
    return uuid5(NAMESPACE_URL, f'character-forge:linked-card:{project_id}:{origin_id}').hex


def project_cards(s: DBSession, project_id: str, view: LinkedView) -> tuple[LinkedView, dict[str, str]]:
    """Translate origin IDs into globally distinct IDs for one character."""
    local = {card.id for card in records(s, 'card', project_id)}
    ids = {key: key if key in local else projected_card_id(project_id, key) for key in view.resolved.cards}
    if len(set(ids.values())) != len(ids):
        raise LinkedConflict('Linked card identity collision.')
    for origin, target in ids.items():
        if origin != target and s.get(Record, target) is not None:
            raise LinkedConflict('Linked card identity collision.')
    cards = {}
    for origin, body in view.resolved.cards.items():
        body = deepcopy(body)
        if body.get('parent_id'):
            body['parent_id'] = ids[body['parent_id']]
        cards[ids[origin]] = body
    result = view.resolved
    references = deepcopy(result.references)
    for ref_id, card_id in reference_card_origins(result).items():
        if isinstance(card_id, str) and card_id in ids:
            references[ref_id]['card_id'] = ids[card_id]
    return LinkedView(Resolved(deepcopy(result.fields), cards, references,
                               deepcopy(result.provenance)), view.version), ids


def empty_state(parent_id: str) -> dict:
    return {'mode': 'linked', 'parent_id': parent_id, 'schema': SCHEMA_VERSION, 'fields': {},
            'cards': {'hidden': [], 'overrides': {}}, 'references': {'hidden': [], 'overrides': {}}}


def create(s: DBSession, parent_id: str, name: str) -> Record:
    """Create a linked project under the caller's write transaction (internal only)."""
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 120:
        raise LinkedConflict('Invalid character name.')
    read(s, parent_id)
    row = Record(id=uuid4().hex, kind='project', body={
        'name': name.strip(), 'instructions': '', 'variant': empty_state(parent_id)})
    s.add(row)
    s.flush()
    read(s, row.id)
    return row


def descendants(s: DBSession, project_id: str) -> list[str]:
    children = {}
    for project in records(s, 'project'):
        state = _state(project)
        if state is not None:
            children.setdefault(state['parent_id'], []).append(project.id)
    found = []
    pending = list(children.get(project_id, []))
    seen = {project_id}
    while pending:
        child = pending.pop()
        if child in seen:
            raise LinkedConflict('Linked character cycle.')
        seen.add(child)
        found.append(child)
        pending.extend(children.get(child, []))
    return found


def replace_state(s: DBSession, project_id: str, expected_version: str, state: dict) -> LinkedView:
    """Replace sparse intent after checking the chain; caller owns commit/rollback.

    This cannot reparent and validates all descendants, including projected card
    identities, before the transaction may commit.
    """
    row = _project(s, project_id)
    old = _state(row)
    if old is None:
        raise LinkedConflict('Character is not linked.')
    if read(s, project_id).version != expected_version:
        raise LinkedConflict('Linked character changed. Reload and try again.')
    proposed = deepcopy(state)
    _validate_state(proposed)
    if proposed['mode'] != 'linked' or proposed['schema'] != SCHEMA_VERSION or proposed['parent_id'] != old['parent_id']:
        raise LinkedConflict('Cannot change the linked source through this operation.')
    # Roll back this operation even if the caller catches the conflict and commits.
    with s.begin_nested():
        row.body = {**row.body, 'variant': proposed}
        s.flush()
        result = read(s, project_id)
        project_cards(s, project_id, result)
        for child in descendants(s, project_id):
            child_view = read(s, child)
            project_cards(s, child, child_view)
        return result


def update_field(s: DBSession, project_id: str, expected_version: str, field: str,
                 action: str, value=None) -> LinkedView:
    """Set, freeze or reset a project field under the caller's write lock."""
    if field not in FIELD_NAMES or action not in ('override', 'freeze', 'reset'):
        raise LinkedConflict('Invalid linked field operation.')
    view = read(s, project_id)
    if view.version != expected_version:
        raise LinkedConflict('Linked character changed. Reload and try again.')
    row = _project(s, project_id)
    state = deepcopy(_state(row))
    if state is None:
        raise LinkedConflict('Character is not linked.')
    if action == 'reset':
        state['fields'].pop(field, None)
    elif action == 'freeze':
        state['fields'][field] = freeze(view.resolved.fields[field])
    else:
        state['fields'][field] = {'mode': 'override', 'value': deepcopy(value)}
    return replace_state(s, project_id, expected_version, state)


def update_card_field(s: DBSession, project_id: str, expected_version: str, card_id: str,
                      field: str, action: str, value=None) -> LinkedView:
    """Change one field of an inherited card using its projected ID."""
    if field not in CARD_FIELDS - {'preset_source'} or action not in ('override', 'freeze', 'reset'):
        raise LinkedConflict('Invalid linked card field operation.')
    view = read(s, project_id)
    if view.version != expected_version:
        raise LinkedConflict('Linked character changed. Reload and try again.')
    _, ids = project_cards(s, project_id, view)
    origins = {projected: origin for origin, projected in ids.items()}
    if card_id not in origins:
        raise LinkedConflict('Inherited card is unavailable.')
    origin = origins[card_id]
    if s.get(Record, origin) is not None and s.get(Record, origin).project_id == project_id:
        raise LinkedConflict('Use the local card editor for locally owned cards.')
    row = _project(s, project_id)
    state = deepcopy(_state(row))
    if state is None:
        raise LinkedConflict('Character is not linked.')
    entries = state['cards']['overrides'].setdefault(origin, {})
    if action == 'reset':
        entries.pop(field, None)
        if not entries:
            state['cards']['overrides'].pop(origin)
    elif action == 'freeze':
        data = CardIn.model_validate({key: view.resolved.cards[origin][key] for key in CARD_FIELDS
                                      if key in view.resolved.cards[origin]}).model_dump()
        entries[field] = freeze(data[field])
    else:
        if field == 'parent_id' and value is not None:
            if not isinstance(value, str) or value not in origins:
                raise LinkedConflict('Choose a card in this character as the parent.')
            value = origins[value]
        entries[field] = {'mode': 'override', 'value': deepcopy(value)}
    return replace_state(s, project_id, expected_version, state)


def update_inherited_card(s: DBSession, project_id: str, expected_version: str, card_id: str,
                          data: dict) -> LinkedView:
    """Apply changed fields together, preserving unchanged override modes."""
    view = read(s, project_id)
    if view.version != expected_version:
        raise LinkedConflict('Linked character changed. Reload and try again.')
    _, ids = project_cards(s, project_id, view)
    origins = {projected: origin for origin, projected in ids.items()}
    origin = origins.get(card_id)
    if origin is None or origin == card_id:
        raise LinkedConflict('Choose an inherited card.')
    current = CardIn.model_validate({key: view.resolved.cards[origin][key] for key in CARD_FIELDS
                                     if key in view.resolved.cards[origin]}).model_dump()
    incoming = deepcopy(data)
    if incoming.get('parent_id') is not None:
        if incoming['parent_id'] not in origins:
            raise LinkedConflict('Choose a card in this character as the parent.')
        incoming['parent_id'] = origins[incoming['parent_id']]
    if incoming.get('preset_source') != current.get('preset_source'):
        raise LinkedConflict('Changing the preset source of an inherited card is not supported.')
    state = deepcopy(_state(_project(s, project_id)))
    entries = state['cards']['overrides'].setdefault(origin, {})
    for field in CARD_FIELDS - {'preset_source'}:
        if incoming[field] != current[field]:
            entries[field] = {'mode': 'override', 'value': deepcopy(incoming[field])}
    if not entries:
        state['cards']['overrides'].pop(origin)
    return replace_state(s, project_id, expected_version, state)


def set_item_hidden(s: DBSession, project_id: str, expected_version: str, kind: str,
                    origin_id: str, *, hidden: bool) -> LinkedView:
    """Hide or restore an inherited item, retaining its local overrides."""
    if kind not in ('cards', 'references') or not isinstance(hidden, bool):
        raise LinkedConflict('Invalid linked item operation.')
    row = _project(s, project_id)
    state = deepcopy(_state(row))
    if state is None:
        raise LinkedConflict('Character is not linked.')
    parent = read(s, state['parent_id']).resolved
    items = parent.cards if kind == 'cards' else parent.references
    if origin_id not in items:
        raise LinkedConflict('Inherited item is unavailable.')
    masks = state[kind]['hidden']
    if hidden and origin_id not in masks:
        masks.append(origin_id)
    if not hidden and origin_id in masks:
        masks.remove(origin_id)
    return replace_state(s, project_id, expected_version, state)


def clear_overrides(s: DBSession, project_id: str, expected_version: str, *, confirmed: bool) -> LinkedView:
    """Clear field overrides after confirmation, retaining local items and masks."""
    if confirmed is not True:
        raise LinkedConflict('Confirm clearing overrides first.')
    row = _project(s, project_id)
    state = deepcopy(_state(row))
    if state is None:
        raise LinkedConflict('Character is not linked.')
    state['fields'] = {}
    state['cards']['overrides'] = {}
    state['references']['overrides'] = {}
    return replace_state(s, project_id, expected_version, state)
