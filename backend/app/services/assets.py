"""Asset upload, gallery deletion, and image export operations."""
import io
import logging
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote
from uuid import uuid4
from fastapi import Body, HTTPException
from PIL import Image, ImageOps
from pydantic import ValidationError
from .. import linked_persistence
from ..db import Record, records, serialize
from ..domain import GalleryBatchIn, GalleryExportIn
from ..image_export import ExportSettings, ImageExportError, ImageExportBusy, export_image
from ..service import get
from .project_export import safe

def normalize_uploaded_image(data):
    if len(data)>20*1024*1024: raise ValueError('Image exceeds 20 MB')
    try:
        image = Image.open(io.BytesIO(data)); image.load(); image = ImageOps.exif_transpose(image).convert('RGBA')
    except Exception: raise ValueError('Upload a valid image.')
    if max(image.size)>8192: raise ValueError('Image dimensions exceed 8192 pixels')
    return image


def upload(deps, id: str, data, filename, role, expected_version):
    image = normalize_uploaded_image(data)
    destination = None
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            project = get(s,id,'project'); existing = [a for a in records(s,'asset',id) if a.body['role']==role]
            if linked_persistence._state(project) is not None:
                try:
                    if not expected_version or linked_persistence.read(s, id).version != expected_version:
                        raise HTTPException(409, 'Linked character changed. Reload and try again.')
                except linked_persistence.LinkedConflict as exc:
                    raise HTTPException(409, str(exc)) from exc
            if role == 'character' and len(existing)>=3: raise ValueError('At most three character references are allowed')
            if role in ['source','style']:
                for a in existing: deps.require_no_linked_dependents(s, id, a.id, 'reference')
                for a in existing: a.body = {**a.body, 'role': 'archived'}
            aid = uuid4().hex; path=aid+'.png'; destination = deps.data_dir/'assets'/path
            image.save(destination)
            deps.mark_edited(s, id)
            r=Record(id=aid,kind='asset',project_id=id,body={'role':role,'path':path,'name':filename or role}); s.add(r); s.flush()
            try:
                if linked_persistence._state(project) is not None:
                    linked_persistence.read(s, id)
                for child in linked_persistence.descendants(s, id):
                    linked_persistence.read(s, child)
            except linked_persistence.LinkedConflict as exc:
                raise HTTPException(409, str(exc)) from exc
            result = serialize(r)
        return result
    except Exception:
        if destination is not None:
            destination.unlink(missing_ok=True)
        raise


def reuse_gallery_asset(deps, project_id: str, asset_id: str, body):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, project_id, 'project')
        source = get(s, asset_id, 'asset')
        if source.project_id != project_id or source.body.get('role') not in ('source', 'output', 'finished'):
            raise HTTPException(409, 'Choose an image that is still available in this gallery.')

        linked = linked_persistence._state(project) is not None
        if linked:
            try:
                if not body.expected_version or linked_persistence.read(s, project_id).version != body.expected_version:
                    raise HTTPException(409, 'Linked character changed. Reload and try again.')
            except linked_persistence.LinkedConflict as exc:
                raise HTTPException(409, str(exc)) from exc

        existing = [asset for asset in records(s, 'asset', project_id) if asset.body.get('role') == body.role]
        if body.role == 'character' and len(existing) >= 3:
            raise ValueError('At most three character references are allowed')
        if body.role in ('source', 'style'):
            for asset in existing:
                deps.require_no_linked_dependents(s, project_id, asset.id, 'reference')
            for asset in existing:
                asset.body = {**asset.body, 'role': 'archived'}

        reused = Record(
            id=uuid4().hex,
            kind='asset',
            project_id=project_id,
            body={'role': body.role, 'path': source.body['path'], 'name': source.body.get('name') or body.role},
        )
        s.add(reused)
        deps.mark_edited(s, project_id)
        s.flush()
        try:
            if linked:
                linked_persistence.read(s, project_id)
                for child in linked_persistence.descendants(s, project_id):
                    linked_persistence.read(s, child)
        except linked_persistence.LinkedConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        result = serialize(reused)
    return result


def detach(deps, id: str):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        a=get(s,id,'asset')
        if linked_persistence._state(get(s, a.project_id, 'project')) is not None:
            raise HTTPException(409, 'Use the linked reference endpoint for this character.')
        if a.body.get('role') in linked_persistence.REFERENCE_ROLES:
            deps.require_no_linked_dependents(s, a.project_id, a.id, 'reference')
        if a.body['role'] != 'archived': deps.mark_edited(s, a.project_id)
        a.body={**a.body,'role':'archived'}
    return {'ok': True}


def asset_file(deps, id: str, download: bool = False):
    with deps.session_factory() as s:
        a = get(s,id,'asset')
        if a.body['role'] == 'deleted': raise HTTPException(404, 'asset not found')
        return deps.data_dir/'assets'/a.body['path'], (safe(a.body['name'])+Path(a.body['path']).suffix) if download else None


def export_asset(deps, id: str, body: Any = Body(...)):
    try:
        options = ExportSettings.model_validate(body)
    except ValidationError:
        raise HTTPException(400, 'Invalid export settings. Use a supported format, positive integer bounds up to 8192, quality 1–100, a boolean lossless value, and a #RRGGBB background; no extra fields.')
    with deps.session_factory() as s:
        asset = get(s, id, 'asset')
        if asset.body['role'] == 'deleted': raise HTTPException(404, 'asset not found')
        path = deps.data_dir / 'assets' / asset.body['path']
        name = asset.body.get('name') or 'asset'
    try:
        with path.open('rb') as source:
            result = export_image(source, options)
    except FileNotFoundError:
        raise HTTPException(404, 'asset not found')
    except ImageExportBusy as exc:
        raise HTTPException(503, str(exc))
    except ImageExportError as exc:
        raise HTTPException(400, str(exc))
    except OSError:
        raise HTTPException(400, 'Unable to read the source image.')
    stem = safe(Path(name.replace('\\', '/')).stem).strip(' .') or 'asset'
    filename = f'{stem}-export-{result.width}x{result.height}.{result.extension}'
    disposition = f"attachment; filename*=UTF-8''{quote(filename, safe='')}"
    return result, disposition


def delete_output(deps, id: str):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        asset = get(s, id, 'asset')
        if asset.body.get('role') not in ('source', 'output', 'finished'):
            raise ValueError('Only gallery images can be deleted here.')
        deps.delete_gallery_assets(s, asset.project_id, [asset])
        for folder in deps.scoped_folders(s, 'gallery_folder', asset.project_id):
            if id in folder.body.get('item_ids', []):
                folder.body = {**folder.body, 'item_ids': [item_id for item_id in folder.body['item_ids'] if item_id != id]}
    try:
        deps.cleanup_deleted_folder_assets()
    except Exception:
        logging.getLogger(__name__).exception('Could not clean up deleted gallery image')
    return {'ok': True}


def delete_selected_gallery_assets(deps, id: str, body: GalleryBatchIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        items = deps.selected_gallery_assets(s, id, body.asset_ids)
        deps.delete_gallery_assets(s, id, items)
        deleting = set(body.asset_ids)
        for folder in deps.scoped_folders(s, 'gallery_folder', id):
            folder.body = {**folder.body, 'item_ids': [item_id for item_id in folder.body.get('item_ids', []) if item_id not in deleting]}
    try:
        deps.cleanup_deleted_folder_assets()
    except Exception:
        logging.getLogger(__name__).exception('Could not clean up deleted gallery images')
    return {'ok': True}


def export_selected_gallery_assets(deps, id: str, body: GalleryExportIn):
    archive_file = tempfile.TemporaryFile(mode='w+b')
    try:
        with deps.session_factory() as s:
            project = get(s, id, 'project')
            items = deps.selected_gallery_assets(s, id, body.asset_ids)
            with zipfile.ZipFile(archive_file, 'w', zipfile.ZIP_DEFLATED) as archive:
                for index, asset in enumerate(items, 1):
                    name = safe(Path(asset.body.get('name', 'asset').replace('\\', '/')).stem).strip(' .') or 'asset'
                    path = deps.data_dir / 'assets' / asset.body['path']
                    try:
                        if body.options is None:
                            archive.write(path, f'{index}-{name}{path.suffix}')
                        else:
                            with path.open('rb') as source:
                                result = export_image(source, body.options)
                            archive.writestr(f'{index}-{name}-export-{result.width}x{result.height}.{result.extension}', result.data)
                    except FileNotFoundError:
                        raise HTTPException(404, f'Could not export {name}: image file not found.')
                    except ImageExportBusy as exc:
                        raise HTTPException(503, f'Could not export {name}: {exc}')
                    except ImageExportError as exc:
                        raise HTTPException(400, f'Could not export {name}: {exc}')
                    except OSError:
                        raise HTTPException(400, f'Could not read {name}.')
            character = safe(project.body['name']).strip(' .') or 'character'
            timestamp = datetime.now(timezone.utc).strftime('%Y-%m-%d_%H-%M-%SZ')
            filename = f'{character}_{timestamp}_{len(items)}-images.zip'
            disposition = f"attachment; filename*=UTF-8''{quote(filename, safe='')}"
        archive_file.seek(0)
    except Exception:
        archive_file.close()
        raise

    def stream_archive():
        try:
            while chunk := archive_file.read(1024 * 1024):
                yield chunk
        finally:
            archive_file.close()

    return stream_archive(), disposition


