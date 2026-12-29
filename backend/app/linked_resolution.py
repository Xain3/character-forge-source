"""Pure resolution of linked variant layers.

This module deliberately does not write records. Callers must read the entire
chain and submit mutations in one transaction. Identity keys are opaque strings;
HTTP IDs and persistent mapping policy belong to the integration layer.
"""
from copy import deepcopy
from dataclasses import dataclass
from typing import Any, Mapping


class ResolutionError(ValueError):
    """The chain or one of its layers cannot be resolved safely."""


@dataclass(frozen=True)
class Resolved:
    fields: dict[str, Any]
    cards: dict[str, dict[str, Any]]
    references: dict[str, dict[str, Any]]
    provenance: dict[str, dict[str, str]]


def _apply_fields(target, entries, provenance, owner):
    for key, entry in entries.items():
        if not isinstance(entry, dict) or entry.get('mode') not in ('override', 'frozen') or 'value' not in entry:
            raise ResolutionError(f'Invalid field entry: {key}')
        target[key] = deepcopy(entry['value'])
        provenance[key] = {'owner': owner, 'mode': entry['mode']}


def _apply_items(target, layer, owner, provenance):
    for key in layer.get('hidden', []):
        if key not in target:
            raise ResolutionError(f'Cannot hide missing item: {key}')
        del target[key]
        provenance.pop(key, None)
    for key, value in layer.get('local', {}).items():
        if key in target:
            raise ResolutionError(f'Duplicate item identity: {key}')
        target[key] = deepcopy(value)
        provenance[key] = {'owner': owner, 'mode': 'local'}
    for key, entries in layer.get('overrides', {}).items():
        # Keep local edits while the same layer hides an inherited item; they
        # become effective again if the item is unhidden.
        if key in layer.get('hidden', []):
            continue
        if key not in target:
            raise ResolutionError(f'Cannot override missing item: {key}')
        item_provenance = provenance.setdefault(key, {})
        _apply_fields(target[key], entries, item_provenance.setdefault('fields', {}), owner)


def resolve(character_id: str, characters: Mapping[str, dict]) -> Resolved:
    """Resolve an oldest-to-newest chain, rejecting corrupt or unavailable links.

    Roots provide ``fields``, ``cards`` and ``references`` dictionaries. Linked
    nodes provide a ``parent_id`` and sparse ``field_entries``, ``cards_layer``
    and ``references_layer`` dictionaries. Independent family relationships must
    be omitted from ``parent_id`` by the persistence adapter.
    """
    chain = []
    seen = set()
    current = character_id
    while current is not None:
        if current in seen:
            raise ResolutionError('Linked character cycle')
        seen.add(current)
        node = characters.get(current)
        if node is None or node.get('trashed'):
            raise ResolutionError(f'Linked character unavailable: {current}')
        chain.append((current, node))
        current = node.get('parent_id')
    root_id, root = chain.pop()
    fields = deepcopy(root.get('fields', {}))
    cards = deepcopy(root.get('cards', {}))
    references = deepcopy(root.get('references', {}))
    provenance = {
        'fields': {key: {'owner': root_id, 'mode': 'local'} for key in fields},
        'cards': {key: {'owner': root_id, 'mode': 'local'} for key in cards},
        'references': {key: {'owner': root_id, 'mode': 'local'} for key in references},
    }
    for owner, node in reversed(chain):
        for patch in node.get('instruction_patches', []):
            fields['instructions'] = patch['instructions']
            provenance['fields']['instructions'] = {'owner': owner, 'mode': 'patch', 'patch_id': patch['id']}
        _apply_fields(fields, node.get('field_entries', {}), provenance['fields'], owner)
        _apply_items(cards, node.get('cards_layer', {}), owner, provenance['cards'])
        layer = node.get('references_layer', {})
        _apply_items(references, layer, owner, provenance['references'])
        # Assignments localized by detachment or preservation keep their workflow order.
        positions = {key: references[key].pop('detached_position') for key in layer.get('local', {})
                     if 'detached_position' in references[key]}
        if positions:
            order = [key for key in references if key not in positions]
            for key, index in sorted(positions.items(), key=lambda pair: pair[1]):
                order.insert(index, key)
            references = {key: references[key] for key in order}
    return Resolved(fields, cards, references, provenance)


def freeze(value: Any) -> dict:
    """Capture a value independently of subsequent mutations to the source."""
    return {'mode': 'frozen', 'value': deepcopy(value)}
