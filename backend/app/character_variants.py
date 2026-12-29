"""Materialize project duplicates and independent variants with their own cards and images."""
from copy import deepcopy
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException

from . import linked_lifecycle, linked_persistence
from .character_markers import new_marker
from .db import Record, records, serialize
from .domain import DuplicateProjectIn, IndependentVariantIn, validate_graph
from .reference_links import LINK, with_links
from .service import get, mark_project_edited


def create_independent_variant(id: str, body: IndependentVariantIn, *, session_factory, data_dir: Path):
    return copy_project(id, body, session_factory=session_factory, data_dir=data_dir, mark_edited=mark_project_edited)


def copy_project(id: str, body: DuplicateProjectIn | IndependentVariantIn, *, session_factory, data_dir: Path, mark_edited):
    independent = isinstance(body, IndependentVariantIn)
    roles = set()
    if independent or body.include_references:
        roles.update(linked_persistence.REFERENCE_ROLES)
    if independent:
        if body.copy_generated:
            roles.add('output')
        if body.copy_finished:
            roles.add('finished')
    copied = []
    try:
        with session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            source = get(s, id, 'project')
            resolved = None
            if source.body.get('variant', {}).get('mode') == 'linked':
                try:
                    resolved = linked_persistence.read(s, id).resolved
                except linked_persistence.LinkedConflict as exc:
                    raise HTTPException(409, str(exc)) from exc
            data = deepcopy(source.body)
            data['marker'] = new_marker(s)
            if resolved is not None:
                data.update(resolved.fields)
            for key in ('trashed_at', 'last_edited_at', 'last_opened_at', 'cover_asset_id', 'variant'):
                data.pop(key, None)
            data.update(name=body.name, display_name=body.display_name)
            if independent:
                data['variant'] = {'parent_id': id, 'mode': 'independent'}
            child = Record(id=uuid4().hex, kind='project', body=data)
            s.add(child)
            cards = resolved.cards if resolved is not None else {row.id: row.body for row in records(s, 'card', id)}
            validate_graph([{'id': key, **card} for key, card in cards.items()])
            card_ids = {key: uuid4().hex for key in cards}
            for key, card in cards.items():
                card_data = deepcopy(card)
                if card_data.get('parent_id'):
                    card_data['parent_id'] = card_ids[card_data['parent_id']]
                s.add(Record(id=card_ids[key], kind='card', project_id=child.id, body=card_data))
            if roles:
                assets = _scoped_assets(s, id, resolved, roles, card_ids)
                _copy_assets(s, child.id, assets, data_dir / 'assets', copied, independent=independent)
            s.flush()
            mark_edited(s, child.id)
            result = serialize(child)
        return result
    except Exception:
        for path in copied:
            path.unlink(missing_ok=True)
        raise


def _scoped_assets(s, project_id, resolved, roles, card_ids):
    if resolved is None:
        assets = {row.id: row.body for row in with_links(s, project_id) if row.body.get('role') in roles}
        scopes = {}
    else:
        assets = dict(resolved.references)
        extra_roles = roles - linked_persistence.REFERENCE_ROLES
        if extra_roles:
            assets.update((row.id, row.body) for row in records(s, 'asset', project_id) if row.body.get('role') in extra_roles)
        scopes = linked_persistence.reference_card_origins(resolved)
    scoped = {}
    for key, asset in assets.items():
        target = scopes.get(key, asset.get('card_id'))
        if target is None or (isinstance(target, str) and target in card_ids):
            scoped[key] = (asset, card_ids.get(target))
    return scoped


def _copy_file(asset_dir, asset, new_id, copied, independent):
    path = linked_lifecycle._reference_file(asset_dir, asset)
    try:
        return linked_lifecycle._copy_reference_file(path, new_id, copied)
    except linked_persistence.LinkedConflict as exc:
        if isinstance(exc.__cause__, FileNotFoundError) and exc.__cause__.filename == str(path):
            message = ('An image file is missing. Restore or remove it before creating a variant.' if independent else
                       'A reference or frame file is missing. Restore or detach it before duplicating.')
            raise HTTPException(400, message) from exc
        # Lifecycle reports I/O failures as conflicts; project copies report server errors.
        if isinstance(exc.__cause__, OSError):
            raise exc.__cause__
        raise


def _copy_assets(s, project_id, assets, asset_dir, copied, *, independent):
    # A variant's references can point forward to optional outputs. Duplicates
    # only reuse images already materialized in reference order.
    asset_ids = {key: uuid4().hex for key in assets} if independent else {}
    for key, (asset, target) in assets.items():
        if not independent:
            asset_ids[key] = uuid4().hex
        new_id = asset_ids[key]
        source = asset.get('asset_id')
        if source in asset_ids:
            s.add(Record(id=new_id, kind=LINK, project_id=project_id, body={
                'asset_id': asset_ids[source], 'role': asset['role'], 'card_id': target,
            }))
            continue
        data = deepcopy(asset)
        data['path'] = _copy_file(asset_dir, asset, new_id, copied, independent)
        if target is not None:
            data['card_id'] = target
        data.pop('asset_id', None)
        if independent:
            data.pop('run_id', None)
            for field in ('origin_asset_id', 'source_id'):
                if data.get(field):
                    if data[field] in asset_ids:
                        data[field] = asset_ids[data[field]]
                    else:
                        data.pop(field)
            if isinstance(data.get('finish'), dict) and data['finish'].get('frame_id'):
                data['finish']['frame_id'] = asset_ids.get(data['finish']['frame_id'])
        else:
            data.pop('origin_asset_id', None)
        s.add(Record(id=new_id, kind='asset', project_id=project_id, body=data))
