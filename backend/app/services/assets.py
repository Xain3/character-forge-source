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
from ..reference_limits import limit_for_role, total_reference_limit
from ..db import Record, records, serialize
from ..domain import GalleryBatchIn, GalleryExportIn
from ..image_export import ExportSettings, ImageExportError, ImageExportBusy, export_image
from ..service import get, settings, effective_openai_default
from ..model_catalog import model_metadata
from .project_export import safe

def normalize_uploaded_image(data):
    if len(data)>20*1024*1024: raise ValueError('Image exceeds 20 MB')
    try:
        image = Image.open(io.BytesIO(data)); image.load(); image = ImageOps.exif_transpose(image).convert('RGBA')
    except Exception: raise ValueError('Upload a valid image.')
    if max(image.size)>8192: raise ValueError('Image dimensions exceed 8192 pixels')
    return image


def workflow_character_limit(mappings):
    for index in range(1, 4):
        if not mappings.get(f'character{index}'):
            return index - 1
    return 3


def validate_scoped_workflow_capacity(s, resolved, role, *, scoped_asset_id=None):
    scopes = linked_persistence.reference_card_origins(resolved)
    target_card_id = scopes.get(scoped_asset_id)
    if scoped_asset_id is not None and target_card_id is None:
        return
    project_count = 0
    card_counts = {}
    for asset_id, card_id in scopes.items():
        if resolved.references[asset_id]['role'] != role:
            continue
        if card_id is None:
            project_count += 1
        elif isinstance(card_id, str) and card_id in resolved.cards and (
            target_card_id is None or card_id == target_card_id
        ):
            card_counts[card_id] = card_counts.get(card_id, 0) + 1
    for card_id, count in card_counts.items():
        card = resolved.cards[card_id]
        if card.get('provider') != 'comfyui' or not card.get('workflow_id'):
            continue
        workflow = s.get(Record, card['workflow_id'])
        if workflow is None or workflow.kind != 'workflow':
            continue
        mappings = workflow.body.get('mappings', {})
        if role != 'character':
            if not mappings.get(role):
                raise linked_persistence.LinkedConflict(
                    f"The workflow for {card['title']!r} has no mapping for {role}."
                )
        elif project_count + count > (limit := workflow_character_limit(mappings)):
            raise linked_persistence.LinkedConflict(
                f"The workflow for {card['title']!r} supports at most {limit} character references."
            )


def validate_reference_change(s, project_id, role, *, linked, scoped_asset_id=None):
    try:
        owners = linked_persistence.descendants(s, project_id)
        owners.insert(0, project_id)
        for owner in owners:
            view = linked_persistence.read(s, owner)
            if role == 'character' or scoped_asset_id is not None:
                validate_scoped_workflow_capacity(s, view.resolved, role, scoped_asset_id=scoped_asset_id)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def upload(deps, id: str, data, filename, role, expected_version):
    image = normalize_uploaded_image(data)
    destination = None
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            project = get(s, id, 'project')
            linked = linked_persistence._state(project) is not None
            linked_view = None
            existing = [
                asset for asset in records(s, 'asset', id)
                if asset.body['role'] == role and asset.body.get('card_id') is None
            ]
            if linked:
                try:
                    linked_view = linked_persistence.read(s, id)
                    if not expected_version or linked_view.version != expected_version:
                        raise HTTPException(409, 'Linked character changed. Reload and try again.')
                except linked_persistence.LinkedConflict as exc:
                    raise HTTPException(409, str(exc)) from exc
            active_count = (
                sum(ref.get('card_id') is None and ref.get('role') in ('source', 'character', 'style')
                    for ref in linked_view.resolved.references.values())
                if linked_view is not None
                else sum(a.body['role'] in ['source', 'character', 'style'] and not a.body.get('card_id')
                         for a in records(s, 'asset', id))
            )
            role_limit = limit_for_role(role)
            if role_limit is not None and len(existing) >= role_limit:
                # Preserve the current replace-on-upload behavior for singleton
                # source and style roles. Other role capacities are strict.
                if role in ['source', 'style'] and role_limit == 1:
                    for a in existing: deps.require_no_linked_dependents(s, id, a.id, 'reference')
                    for a in existing: a.body = {**a.body, 'role': 'archived'}
                else:
                    raise ValueError(f'The {role} reference limit ({role_limit}) has been reached.')
            total_limit = total_reference_limit()
            replacing_singleton = role in ['source', 'style'] and role_limit == 1 and bool(existing)
            after_upload_count = active_count - (len(existing) if replacing_singleton else 0) + 1
            if total_limit is not None and after_upload_count > total_limit:
                raise ValueError(f'The overall reference limit ({total_limit}) has been reached.')
            aid = uuid4().hex; path=aid+'.png'; destination = deps.data_dir/'assets'/path
            image.save(destination)
            deps.mark_edited(s, id)
            r=Record(id=aid,kind='asset',project_id=id,body={'role':role,'path':path,'name':filename or role}); s.add(r); s.flush()
            validate_reference_change(s, id, role, linked=linked)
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
        linked = linked_persistence._state(project) is not None
        linked_view = None
        if linked:
            try:
                linked_view, _ = linked_persistence.project_cards(
                    s, project_id, linked_persistence.read(s, project_id)
                )
                if not body.expected_version or linked_view.version != body.expected_version:
                    raise HTTPException(409, 'Linked character changed. Reload and try again.')
            except linked_persistence.LinkedConflict as exc:
                raise HTTPException(409, str(exc)) from exc
        cards = linked_view.resolved.cards if linked_view is not None else {
            card.id: card.body for card in records(s, 'card', project_id)
        }
        source_is_gallery_image = (
            source.project_id == project_id and source.body.get('role') in ('source', 'output', 'finished')
        )
        source_is_inherited_reference = linked_view is not None and asset_id in linked_view.resolved.references
        if not source_is_gallery_image and not source_is_inherited_reference:
            raise HTTPException(409, 'Choose an image that is still available in this gallery.')
        source_path = deps.data_dir / 'assets' / source.body.get('path', '')
        if source_path.resolve().parent != (deps.data_dir / 'assets').resolve() or not source_path.is_file():
            raise HTTPException(409, 'This image is no longer available. Reload the gallery and try again.')
        if body.target_card_id is None:
            project_references = (
                [
                    (ref_id, reference)
                    for ref_id, reference in linked_view.resolved.references.items()
                    if reference.get('card_id') is None
                ]
                if linked_view is not None
                else [
                    (asset.id, asset.body)
                    for asset in records(s, 'asset', project_id)
                    if asset.body.get('role') in linked_persistence.REFERENCE_ROLES
                    and asset.body.get('card_id') is None
                ]
            )
            if body.role in ('source', 'style') and limit_for_role(body.role) == 1:
                for existing_id, reference in project_references:
                    if reference.get('role') != body.role:
                        continue
                    existing = s.get(Record, existing_id)
                    if existing and existing.project_id == project_id:
                        deps.require_no_linked_dependents(s, project_id, existing.id, 'reference')
                        existing.body = {**existing.body, 'role': 'archived'}
            if not cards:
                raise HTTPException(409, 'Create a card before adding a project reference.')
            for target_card in cards.values():
                if target_card.get('provider') == 'comfyui':
                    workflow_id = target_card.get('workflow_id')
                    workflow = get(s, workflow_id, 'workflow') if workflow_id else None
                    mappings = workflow.body.get('mappings', {}) if workflow else {}
                    if body.role == 'character':
                        character_count = len([
                            item for item in project_references if item[1].get('role') == 'character'
                        ]) + 1
                        if character_count > workflow_character_limit(mappings):
                            raise HTTPException(
                                409,
                                f"This card workflow supports at most {workflow_character_limit(mappings)} character references.",
                            )
                    elif not mappings.get(body.role):
                        raise HTTPException(
                            400,
                            f"This card workflow does not support the {body.role} reference role.",
                        )
                elif target_card.get('provider') == 'openai':
                    model_id = target_card.get('model_override') or settings(s).get('openai_model') or effective_openai_default(s)
                    supported = model_metadata('openai', model_id).get('capabilities', {}).get('image_editing')
                    if not supported:
                        raise HTTPException(400, 'This card model does not support reference images.')
            reused = Record(
                id=uuid4().hex,
                kind='asset',
                project_id=project_id,
                body={
                    'role': body.role,
                    'path': source.body['path'],
                    'name': source.body.get('name') or body.role,
                    'card_id': None,
                    'origin_asset_id': source.body.get('origin_asset_id') or asset_id,
                },
            )
            s.add(reused)
            deps.mark_edited(s, project_id)
            s.flush()
            validate_reference_change(s, project_id, body.role, linked=linked)
            return serialize(reused)
        if body.target_card_id not in cards:
            raise HTTPException(409, 'Choose a card that is still available in this character.')
        target_card = cards[body.target_card_id]
        if target_card.get('provider') == 'comfyui':
            workflow_id = target_card.get('workflow_id')
            workflow = get(s, workflow_id, 'workflow') if workflow_id else None
            mappings = workflow.body.get('mappings', {}) if workflow else {}
            character_limit = workflow_character_limit(mappings)
            supported_roles = {role for role in ('source', 'style') if mappings.get(role)}
            if character_limit:
                supported_roles.add('character')
        elif target_card.get('provider') == 'openai':
            model_id = target_card.get('model_override') or settings(s).get('openai_model') or effective_openai_default(s)
            supported_roles = (
                {'source', 'character', 'style'}
                if model_metadata('openai', model_id).get('capabilities', {}).get('image_editing')
                else set()
            )
            character_limit = 3 if 'character' in supported_roles else 0
        else:
            supported_roles = set()
            character_limit = 0
        if body.role not in supported_roles:
            raise HTTPException(400, 'This card model or workflow does not support that reference role.')
        source_is_gallery_image = (
            source.project_id == project_id and source.body.get('role') in ('source', 'output', 'finished')
        )
        source_is_inherited_reference = linked_view is not None and asset_id in linked_view.resolved.references
        if not source_is_gallery_image and not source_is_inherited_reference:
            raise HTTPException(409, 'Choose an image that is still available in this gallery.')
        source_path = deps.data_dir / 'assets' / source.body.get('path', '')
        if source_path.resolve().parent != (deps.data_dir / 'assets').resolve() or not source_path.is_file():
            raise HTTPException(409, 'This image is no longer available. Reload the gallery and try again.')

        effective_references = (
            list(linked_view.resolved.references.items())
            if linked_view is not None
            else [(asset.id, asset.body) for asset in records(s, 'asset', project_id)
                  if asset.body.get('role') in linked_persistence.REFERENCE_ROLES]
        )
        applicable_references = [
            (ref_id, reference)
            for ref_id, reference in effective_references
            if reference.get('card_id') in (None, body.target_card_id)
        ]
        matching_references = [(ref_id, reference) for ref_id, reference in applicable_references
                               if reference.get('role') == body.role]
        if body.role == 'character' and len(matching_references) >= character_limit:
            raise ValueError(f'At most {character_limit} character references are supported by this card.')
        if body.role in ('source', 'style') and limit_for_role(body.role) == 1:
            for existing_id, reference in matching_references:
                if reference.get('card_id') != body.target_card_id:
                    continue
                existing = s.get(Record, existing_id)
                if existing and existing.project_id == project_id:
                    deps.require_no_linked_dependents(s, project_id, existing.id, 'reference')
                    existing.body = {**existing.body, 'role': 'archived'}
                elif linked_view is not None and existing_id in linked_view.resolved.references:
                    try:
                        linked_persistence.set_item_hidden(
                            s, project_id, body.expected_version, 'references', existing_id, hidden=True
                        )
                    except linked_persistence.LinkedConflict as exc:
                        raise HTTPException(409, str(exc)) from exc

        reused = Record(
            id=uuid4().hex,
            kind='asset',
            project_id=project_id,
            body={
                'role': body.role,
                'path': source.body['path'],
                'name': source.body.get('name') or body.role,
                'card_id': body.target_card_id,
                'origin_asset_id': source.body.get('origin_asset_id') or asset_id,
            },
        )
        s.add(reused)
        deps.mark_edited(s, project_id)
        s.flush()
        validate_reference_change(s, project_id, body.role, linked=linked, scoped_asset_id=reused.id)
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


