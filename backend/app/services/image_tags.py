"""Image tag operations and their transaction boundaries."""
from datetime import datetime, timezone

from fastapi import HTTPException

from ..db import Record, records, serialize
from ..service import get

IMAGE_TAG_ROLES = ('source', 'output', 'finished')

def image_tag_assets(s):
    return [asset for asset in records(s, 'asset') if asset.body.get('role') in IMAGE_TAG_ROLES]

def list_image_tags(session_factory):
    with session_factory() as s:
        assets = image_tag_assets(s)
        return [{**serialize(tag), 'count': sum(tag.id in asset.body.get('image_tag_ids', []) for asset in assets)} for tag in records(s, 'image_tag')]

def create_image_tag(session_factory, body):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        if any(tag.body['name'].casefold() == body.name.casefold() for tag in records(s, 'image_tag')): raise HTTPException(409, 'Tag already exists.')
        tag = Record(kind='image_tag', body={'name': body.name}); s.add(tag); s.flush()
        return {**serialize(tag), 'count': 0}

def rename_image_tag(session_factory, id: str, body):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        tag = get(s, id, 'image_tag')
        target = next((other for other in records(s, 'image_tag') if other.id != id and other.body['name'].casefold() == body.name.casefold()), None)
        if target and not body.merge: raise HTTPException(409, 'Tag already exists; confirm merge.')
        if target:
            for asset in records(s, 'asset'):
                ids = asset.body.get('image_tag_ids', [])
                if id in ids: asset.body = {**asset.body, 'image_tag_ids': list(dict.fromkeys(target.id if item == id else item for item in ids))}
            s.delete(tag)
            return serialize(target)
        tag.body = {**tag.body, 'name': body.name}
        return serialize(tag)

def delete_image_tag(session_factory, id: str):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        tag = get(s, id, 'image_tag')
        for asset in records(s, 'asset'):
            ids = asset.body.get('image_tag_ids', [])
            if id in ids: asset.body = {**asset.body, 'image_tag_ids': [item for item in ids if item != id]}
        s.delete(tag)
    return {'ok': True}

def batch_image_tags(session_factory, body):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        get(s, body.tag_id, 'image_tag')
        assets = [s.get(Record, asset_id) for asset_id in dict.fromkeys(body.asset_ids)]
        if any(not asset or asset.kind != 'asset' for asset in assets): raise HTTPException(404, 'asset not found')
        if any(asset.body.get('role') not in IMAGE_TAG_ROLES for asset in assets): raise ValueError('Choose images from a gallery.')
        changed_projects = set()
        for asset in assets:
            ids = asset.body.get('image_tag_ids', [])
            updated = list(dict.fromkeys([*ids, body.tag_id])) if body.action == 'add' else [item for item in ids if item != body.tag_id]
            if updated != ids:
                asset.body = {**asset.body, 'image_tag_ids': updated}
                changed_projects.add(asset.project_id)
        for project_id in changed_projects:
            project = s.get(Record, project_id)
            if project and project.kind == 'project':
                project.body = {**project.body, 'last_edited_at': datetime.now(timezone.utc).isoformat()}
    return {'ok': True}

def image_tag_asset_file(session_factory, data_dir, id: str):
    with session_factory() as s:
        asset = s.get(Record, id)
        if not asset or asset.kind != 'asset' or asset.body.get('role') not in IMAGE_TAG_ROLES:
            raise HTTPException(404, 'asset not found')
        project = s.get(Record, asset.project_id)
        if not project or project.kind != 'project': raise HTTPException(404, 'asset not found')
        return data_dir / 'assets' / asset.body['path']

def all_tagged_assets(session_factory, include_trashed: bool = False):
    with session_factory() as s:
        projects = {p.id: p for p in records(s, 'project')}
        return [{**serialize(a), 'project_id': a.project_id, 'project_name': projects[a.project_id].body['name'], 'trashed': bool(projects[a.project_id].body.get('trashed_at'))}
                for a in image_tag_assets(s) if a.project_id in projects and (include_trashed or not projects[a.project_id].body.get('trashed_at'))]

