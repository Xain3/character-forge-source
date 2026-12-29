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

from .reference_links import with_links
from .db import Record, records
from .character_markers import new_marker
from .domain import CardIn, ProjectText, SavedSource, validate_graph
from .linked_resolution import Resolved, ResolutionError, freeze, resolve
from .reference_limits import ROLES, effective_limit, get_reference_limits, provider_limits, replaces_shared

SCHEMA_VERSION = 1
REFERENCE_ROLES = frozenset((*ROLES, 'frame'))
FIELD_NAMES = frozenset(ProjectText.model_fields)
CARD_FIELDS = frozenset({'prompt_values', 'title', 'prompt', 'provider', 'parameters', 'workflow_id', 'parent_id',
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
    required = {'mode', 'parent_id', 'schema', 'fields', 'cards', 'references'}
    if not isinstance(state, dict) or set(state) - {'instruction_patches'} != required:
        raise LinkedConflict('Invalid linked character metadata.')
    patches = state.get('instruction_patches', [])
    if (not isinstance(patches, list) or not all(isinstance(key, str) and key for key in patches)
            or len(set(patches)) != len(patches)):
        raise LinkedConflict('Invalid instruction patch order.')
    _entries(state['fields'], FIELD_NAMES)
    for name, entry in state['fields'].items():
        if not isinstance(entry['value'], str):
            raise LinkedConflict(f'{name.capitalize()} must be text.')
    _layer(state['cards'], CARD_LAYER_FIELDS)
    for entries in state['cards']['overrides'].values():
        if 'saved_source' in entries and entries['saved_source']['value'] is not None:
            try:
                SavedSource.model_validate(entries['saved_source']['value'])
            except ValueError as exc:
                raise LinkedConflict('Invalid saved-card link.') from exc
    # Reference bytes and roles cannot be changed through generic field edits.
    _layer(state['references'], frozenset())


def instruction_patches(s, ids):
    patches = []
    for key in ids:
        row = s.get(Record, key)
        if row is None or row.kind != 'instruction_patch':
            raise LinkedConflict('An instruction patch is unavailable.')
        patches.append({'id': key, **row.body})
    return patches


def _read_chain(s: DBSession, project_id: str, *, nodes=None):
    chain = {}
    seen = set()
    while project_id is not None:
        if project_id in seen:
            raise LinkedConflict('Linked character cycle.')
        seen.add(project_id)
        if nodes is not None and project_id in nodes:
            chain[project_id] = nodes[project_id]
            project_id = nodes[project_id].get('parent_id')
            continue
        project = _project(s, project_id)
        state = _state(project)
        cards = {row.id: deepcopy(row.body) for row in records(s, 'card', project_id)}
        refs = {row.id: deepcopy(row.body) for row in with_links(s, project_id)
                if row.body.get('role') in REFERENCE_ROLES}
        if state is None:
            chain[project_id] = {'fields': {key: project.body.get(key, '') for key in FIELD_NAMES},
                                 'cards': cards, 'references': refs}
            project_id = None
        else:
            _validate_state(state)
            chain[project_id] = {
                'parent_id': state['parent_id'], 'field_entries': deepcopy(state['fields']),
                'cards_layer': {**deepcopy(state['cards']), 'local': cards},
                'references_layer': {**deepcopy(state['references']), 'local': refs},
            }
            if state.get('instruction_patches'):
                chain[project_id]['instruction_patches'] = instruction_patches(s, state['instruction_patches'])
            project_id = state['parent_id']
    if nodes is not None:
        nodes.update(chain)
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


def reference_scopes(result: Resolved):
    scopes = {key: {role: [] for role in ROLES} for key in [None, *result.cards]}
    for ref_id, card_id in reference_card_origins(result).items():
        role = result.references[ref_id].get('role')
        if role in ROLES and (card_id is None or isinstance(card_id, str) and card_id in result.cards):
            scopes[card_id][role].append(ref_id)
    return scopes


def effective_references(s: DBSession, result: Resolved):
    scopes = reference_scopes(result)
    yield None, scopes[None], {}
    for card_id, card in result.cards.items():
        provider = provider_limits(s, card)
        character_limit = effective_limit(get_reference_limits()['character'], provider.get('character'))
        own = scopes[card_id]
        for role in ROLES:
            if not own[role] or not replaces_shared(role, character_limit):
                own[role].extend(scopes[None][role])
        yield card_id, own, provider


def validate_reference_limits(s: DBSession, result: Resolved) -> None:
    """Validate effective references using the same scopes as linked reads."""
    limits = get_reference_limits()
    for card_id, references, provider in effective_references(s, result):
        counts = {role: len(items) for role, items in references.items()}
        if card_id is not None:
            card = result.cards[card_id]
            for role in counts:
                provider_limit = provider.get(role)
                limit = effective_limit(limits[role], provider_limit)
                if limit is not None and counts[role] > limit:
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
    return resolve_chain(s, project_id, chain)


def read_many(s: DBSession, owners) -> dict[str, LinkedView]:
    """Share raw ancestors only within this uninterrupted read pass."""
    nodes = {}
    return {owner: resolve_chain(s, owner, _read_chain(s, owner, nodes=nodes)) for owner in owners}


def resolve_chain(s: DBSession, project_id: str, chain: dict) -> LinkedView:
    """Validate and version the exact chain read or proposed in this transaction."""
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
    inherited = [target for origin, target in ids.items() if origin != target]
    if inherited and s.query(Record.id).filter(Record.id.in_(inherited)).first():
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
        'marker': new_marker(s),
        'name': name.strip(), 'instructions': '', 'variant': empty_state(parent_id)})
    s.add(row)
    s.flush()
    read(s, row.id)
    return row


def _children(s: DBSession):
    children = {}
    for project in records(s, 'project'):
        state = _state(project)
        if state is not None:
            children.setdefault(state['parent_id'], []).append(project.id)
    return children


def _descendants(children, project_id):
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


def descendants(s: DBSession, project_id: str) -> list[str]:
    return _descendants(_children(s), project_id)


@dataclass(frozen=True)
class Family:
    root: str
    views: dict[str, LinkedView]
    branches: dict[str, list[str]]

    @property
    def versions(self):
        return {owner: view.version for owner, view in self.views.items()}

    def check_versions(self, expected):
        if self.versions != expected:
            raise LinkedConflict('Linked dependencies changed. Review them again.')


def read_family(s: DBSession, project_id: str) -> Family:
    children = _children(s)
    owners = [project_id, *_descendants(children, project_id)]
    branches = {child: [child, *_descendants(children, child)]
                for child in reversed(children.get(project_id, []))}
    return Family(project_id, read_many(s, owners), branches)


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
    return _write_state(s, row, state)


def _write_state(s, row, state):
    """Only called immediately after checking the version under the write lock."""
    project_id = row.id
    old = _state(row)
    proposed = deepcopy(state)
    _validate_state(proposed)
    if proposed['mode'] != 'linked' or proposed['schema'] != SCHEMA_VERSION or proposed['parent_id'] != old['parent_id']:
        raise LinkedConflict('Cannot change the linked source through this operation.')
    # Roll back this operation even if the caller catches the conflict and commits.
    with s.begin_nested():
        row.body = {**row.body, 'variant': proposed}
        s.flush()
        views = read_many(s, [project_id, *descendants(s, project_id)])
        for owner, view in views.items():
            project_cards(s, owner, view)
        return views[project_id]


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
    return _write_state(s, row, state)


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
    if origin == card_id:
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
    return _write_state(s, row, state)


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
    row = _project(s, project_id)
    state = deepcopy(_state(row))
    entries = state['cards']['overrides'].setdefault(origin, {})
    for field in CARD_FIELDS - {'preset_source'}:
        if incoming[field] != current[field]:
            entries[field] = {'mode': 'override', 'value': deepcopy(incoming[field])}
    if not entries:
        state['cards']['overrides'].pop(origin)
    return _write_state(s, row, state)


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
