"""Lifecycle operations for persisted linked characters.

Linked creation remains internal until all existing editing routes support it.
"""
from copy import deepcopy
from pathlib import Path
import shutil
from uuid import uuid4

from .db import Record, records
from .linked_persistence import LinkedConflict, _project, _state, descendants, project_cards, read


def _remap_layer(layer, mapping, *, cards=False):
    layer['hidden'] = [mapping.get(key, key) for key in layer['hidden']]
    result = {}
    for key, entries in layer['overrides'].items():
        entries = deepcopy(entries)
        if cards and 'parent_id' in entries:
            parent = entries['parent_id']['value']
            entries['parent_id']['value'] = mapping.get(parent, parent)
        new_key = mapping.get(key, key)
        if new_key in result:
            raise LinkedConflict('Card or reference identity collision during detachment.')
        result[new_key] = entries
    layer['overrides'] = result


def detach(project_id, expected_version, *, session_factory, data_dir):
    """Materialize one child and remap descendants; clean copies on failure.

    This function owns the transaction and must not be called from another one.
    Existing run card IDs that would change are rejected, pending stable per-
    character IDs for inherited cards and their history.
    """
    copied = []
    try:
        with session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            project = _project(s, project_id)
            state = _state(project)
            if state is None:
                raise LinkedConflict('Character is not linked.')
            if any(set(state[kind]['hidden']) & set(state[kind]['overrides']) for kind in ('cards', 'references')):
                raise LinkedConflict('Restore hidden items with local overrides before detaching.')
            view = read(s, project_id)
            if view.version != expected_version:
                raise LinkedConflict('Linked character changed. Reload and try again.')
            children = descendants(s, project_id)
            for child in children:
                read(s, child)
            local_cards = {row.id: row for row in records(s, 'card', project_id)}
            local_refs = {row.id: row for row in records(s, 'asset', project_id)}
            _, card_map = project_cards(s, project_id, view)
            ref_map = {key: (key if key in local_refs else uuid4().hex) for key in view.resolved.references}
            inherited = {key for key, value in card_map.items() if key != value}
            if any(run.body.get('card_id') in inherited for run in records(s, 'run', project_id)):
                raise LinkedConflict('Detach is unavailable while inherited card history requires its original identity.')
            for owner in children:
                _, projected = project_cards(s, owner, read(s, owner))
                changing = inherited | {projected[key] for key in inherited if key in projected}
                if any(run.body.get('card_id') in changing for run in records(s, 'run', owner)):
                    raise LinkedConflict('Detach is unavailable while descendant card history requires its original identity.')
                if any(row.body.get('card_id') in changing for kind in ('card_preview', 'cleared_preview')
                       for row in records(s, kind, owner)):
                    raise LinkedConflict('Detach is unavailable while descendant card previews require their original identity.')
            for key, body in view.resolved.cards.items():
                data = deepcopy(body)
                parent = data.get('parent_id')
                if parent:
                    data['parent_id'] = card_map.get(parent, parent)
                if key in local_cards:
                    local_cards[key].body = data
                else:
                    s.add(Record(id=card_map[key], kind='card', project_id=project_id, body=data))
            asset_dir = Path(data_dir) / 'assets'
            for key, body in view.resolved.references.items():
                if key in local_refs:
                    continue
                path = body.get('path')
                if not isinstance(path, str) or not path or (asset_dir / path).resolve().parent != asset_dir.resolve():
                    raise LinkedConflict('Invalid reference path.')
                source = asset_dir / path
                destination = asset_dir / ('project-copy-' + ref_map[key] + source.suffix)
                try:
                    with source.open('rb') as src, destination.open('xb') as dst:
                        copied.append(destination)
                        shutil.copyfileobj(src, dst)
                except OSError as exc:
                    raise LinkedConflict('Could not preserve a reference file.') from exc
                data = deepcopy(body)
                data['path'] = destination.name
                data.pop('run_id', None)
                data.pop('source_id', None)
                s.add(Record(id=ref_map[key], kind='asset', project_id=project_id, body=data))
            for child_id in children:
                child = _project(s, child_id)
                child_state = deepcopy(_state(child))
                _remap_layer(child_state['cards'], card_map, cards=True)
                _remap_layer(child_state['references'], ref_map)
                child.body = {**child.body, 'variant': child_state}
                for card in records(s, 'card', child_id):
                    parent = card.body.get('parent_id')
                    if parent in card_map and card_map[parent] != parent:
                        card.body = {**card.body, 'parent_id': card_map[parent]}
            project.body = {**project.body, 'instructions': view.resolved.fields['instructions'],
                            'variant': {'mode': 'independent', 'parent_id': state['parent_id']}}
            s.flush()
            read(s, project_id)
            for child in children:
                read(s, child)
            return {'id': project_id, 'cards': card_map, 'references': ref_map}
    except Exception:
        for path in copied:
            path.unlink(missing_ok=True)
        raise
