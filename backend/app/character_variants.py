"""Character variant operations, separate from HTTP routing.

Independent variants own their copied data. Future linked variants should define
resolution and lifecycle rules here or in dedicated domain modules rather than
changing the independent copy semantics.
"""
from copy import deepcopy
from pathlib import Path
import shutil
from uuid import uuid4

from fastapi import HTTPException

from .db import Record, records, serialize
from .domain import IndependentVariantIn, validate_graph
from .service import get, mark_project_edited


def create_independent_variant(id: str, body: IndependentVariantIn, *, session_factory, data_dir: Path):
    copied = []
    try:
        with session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            source = get(s, id, 'project')
            if source.body.get('variant', {}).get('mode') == 'linked':
                raise HTTPException(409, 'Detach this linked character before making an independent variant.')
            data = deepcopy(source.body)
            for key in ('trashed_at', 'last_edited_at', 'last_opened_at', 'cover_asset_id'):
                data.pop(key, None)
            data.update(name=body.name, variant={'parent_id': id, 'mode': 'independent'})
            child = Record(id=uuid4().hex, kind='project', body=data)
            s.add(child)
            cards = records(s, 'card', id)
            validate_graph([serialize(card) for card in cards])
            card_ids = {card.id: uuid4().hex for card in cards}
            for card in cards:
                card_data = deepcopy(card.body)
                if card_data.get('parent_id'):
                    card_data['parent_id'] = card_ids[card_data['parent_id']]
                s.add(Record(id=card_ids[card.id], kind='card', project_id=child.id, body=card_data))
            roles = {'source', 'character', 'style', 'frame'}
            if body.copy_generated: roles.add('output')
            if body.copy_finished: roles.add('finished')
            assets = [asset for asset in records(s, 'asset', id) if asset.body.get('role') in roles]
            asset_ids = {asset.id: uuid4().hex for asset in assets}
            for asset in assets:
                new_id = asset_ids[asset.id]
                path = 'project-copy-' + new_id + Path(asset.body['path']).suffix
                destination = data_dir / 'assets' / path
                try:
                    src = (data_dir / 'assets' / asset.body['path']).open('rb')
                except FileNotFoundError:
                    raise HTTPException(400, 'An image file is missing. Restore or remove it before creating a variant.')
                with src, destination.open('xb') as dst:
                    copied.append(destination)
                    shutil.copyfileobj(src, dst)
                asset_data = {**deepcopy(asset.body), 'path': path}
                # Runs are deliberately not copied; never retain a foreign run ID.
                asset_data.pop('run_id', None)
                if asset_data.get('source_id'):
                    if asset_data['source_id'] in asset_ids:
                        asset_data['source_id'] = asset_ids[asset_data['source_id']]
                    else:
                        asset_data.pop('source_id')
                if isinstance(asset_data.get('finish'), dict) and asset_data['finish'].get('frame_id'):
                    asset_data['finish']['frame_id'] = asset_ids.get(asset_data['finish']['frame_id'])
                s.add(Record(id=new_id, kind='asset', project_id=child.id, body=asset_data))
            s.flush()
            mark_project_edited(s, child.id)
            result = serialize(child)
        return result
    except Exception:
        for path in copied: path.unlink(missing_ok=True)
        raise
