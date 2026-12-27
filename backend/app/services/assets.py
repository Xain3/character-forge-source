"""Asset upload, gallery deletion, and image export operations."""
import io
import logging
import tempfile
import zipfile
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote
from uuid import uuid4
from fastapi import Body, HTTPException
from PIL import Image, ImageOps
from pydantic import ValidationError
from ..reference_links import LINK, reference_row, remove_reference, resolve_links, with_links
from .. import linked_persistence
from ..reference_limits import ROLES, effective_limit, limit_for_role, provider_limits
from ..db import Record, records, serialize
from ..domain import GalleryBatchIn, GalleryExportIn
from ..image_export import ExportSettings, ImageExportError, ImageExportBusy, export_image
from ..service import get, validate_added_reference
from .project_export import safe
from .dependencies import GalleryDependencies
from . import folder_support, linked_support

def normalize_uploaded_image(data):
    if len(data)>20*1024*1024: raise ValueError('Image exceeds 20 MB')
    try:
        image = Image.open(io.BytesIO(data)); image.load(); image = ImageOps.exif_transpose(image).convert('RGBA')
    except Exception: raise ValueError('Upload a valid image.')
    if max(image.size)>8192: raise ValueError('Image dimensions exceed 8192 pixels')
    return image


def validate_reference_change(s, project_id, added_id):
    try:
        for owner in [project_id, *linked_persistence.descendants(s, project_id)]:
            result = linked_persistence.read(s, owner).resolved
            validate_added_reference(s, result, added_id)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def shared_role_limit(role, configured_limit, card_limits, references):
    # A single-slot character override hides the shared set. Removing that
    # override must not implicitly authorize deleting the shared set too.
    overrides = {ref.get('card_id') for _, ref in references if ref.get('role') == role}
    consumers = [
        limit for card_id, limit in card_limits.items()
        if limit is not None and not (role == 'character' and limit == 1 and card_id in overrides)
    ]
    return min(consumers, default=configured_limit)


def upload(deps: GalleryDependencies, id: str, data, filename, role, expected_version, remove_reference_ids=None):
    image = normalize_uploaded_image(data)
    destination = None
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            project = get(s, id, 'project')
            linked = linked_persistence._state(project) is not None
            linked_view = None
            if linked:
                try:
                    linked_view = linked_persistence.read(s, id)
                    if not expected_version or linked_view.version != expected_version:
                        raise HTTPException(409, 'Linked character changed. Reload and try again.')
                except linked_persistence.LinkedConflict as exc:
                    raise HTTPException(409, str(exc)) from exc
            card_view = linked_persistence.project_cards(s, id, linked_view)[0] if linked_view else None
            reference_items = (
                list(card_view.resolved.references.items())
                if card_view is not None
                else [(asset.id, asset.body) for asset in with_links(s, id)
                      if asset.body.get('role') in linked_persistence.REFERENCE_ROLES]
            )
            cards = card_view.resolved.cards if card_view else {
                card.id: card.body for card in records(s, 'card', id)
            }
            remove_ids = set(remove_reference_ids or [])
            if not valid_removal_selection(reference_items, cards, remove_ids):
                raise HTTPException(409, 'Choose references available to this character.')
            role_limit = limit_for_role(role)
            if not linked and not cards and role_limit is not None and role_limit != 1:
                count = sum(reference.get('role') == role and reference.get('card_id') is None
                            and reference_id not in remove_ids
                            for reference_id, reference in reference_items)
                if count >= role_limit:
                    raise ValueError(f'The {role} reference limit ({role_limit}) has been reached.')
            if role in ROLES and cards:
                card_limits = {
                    card_id: effective_limit(role_limit, provider_limits(s, card).get(role))
                    for card_id, card in cards.items()
                }
                role_limit = shared_role_limit(role, role_limit, card_limits, reference_items)
            if role_limit == 1:
                remove_ids.update(
                    ref_id for ref_id, reference in reference_items
                    if reference.get('role') == role and reference.get('card_id') is None
                )
            stage_reference_removals(deps, s, project, remove_ids, linked_view)
            aid = uuid4().hex; path=aid+'.png'; destination = deps.data_dir/'assets'/path
            image.save(destination)
            deps.mark_edited(s, id)
            r=Record(id=aid,kind='asset',project_id=id,body={'role':role,'path':path,'name':filename or role}); s.add(r); s.flush()
            validate_reference_change(s, id, aid)
            result = serialize(r)
        return result
    except Exception:
        if destination is not None:
            destination.unlink(missing_ok=True)
        raise


def valid_removal_selection(references, cards, remove_ids):
    """Allow shared and card references in the affected scopes, including overrides."""
    candidates = {
        ref_id for ref_id, reference in references
        if reference.get('card_id') is None or reference.get('card_id') in cards
    }
    return remove_ids.issubset(candidates)


def stage_reference_removals(deps: GalleryDependencies, s, project, reference_ids, linked_view):
    """Stage removals in the caller's transaction for validation with the new reference."""
    local = []
    inherited = []
    for reference_id in sorted(reference_ids):
        row = s.get(Record, reference_id)
        if row is not None and row.kind in ('asset', LINK) and row.project_id == project.id:
            linked_support.require_no_linked_dependents(s, project.id, row.id, 'reference')
            local.append(row)
        elif linked_view is not None and reference_id in linked_view.resolved.references:
            inherited.append(reference_id)
        else:
            raise HTTPException(409, 'A selected reference is no longer available.')

    for row in local:
        remove_reference(s, row)
    if inherited:
        state = deepcopy(linked_persistence._state(project))
        state['references']['hidden'].extend(inherited)
        project.body = {**project.body, 'variant': state}


def reuse_gallery_asset(deps: GalleryDependencies, project_id: str, asset_id: str, body):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, project_id, 'project')
        source = s.get(Record, asset_id)
        if source is None or source.kind != 'asset':
            raise HTTPException(409, 'This image is no longer available. Reload the gallery and try again.')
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
        source_is_local_image = (
            source.project_id == project_id and source.body.get('role') in ('source', 'composition', 'output', 'finished')
        )
        reference_items = (
            list(linked_view.resolved.references.items())
            if linked_view is not None
            else [(asset.id, asset.body) for asset in with_links(s, project_id)
                  if asset.body.get('role') in linked_persistence.REFERENCE_ROLES]
        )
        source_is_visible = any(
            ref.get('asset_id', ref_id) == asset_id and ref['role'] in ROLES
            for ref_id, ref in reference_items
        )
        if not source_is_local_image and not source_is_visible:
            raise HTTPException(409, 'Choose an image that is still available in this gallery.')
        source_path = deps.data_dir / 'assets' / source.body.get('path', '')
        if source_path.resolve().parent != (deps.data_dir / 'assets').resolve() or not source_path.is_file():
            raise HTTPException(409, 'This image is no longer available. Reload the gallery and try again.')
        if body.target_card_id is None and not cards:
            raise HTTPException(409, 'Create a card before adding a project reference.')
        if body.target_card_id is not None and body.target_card_id not in cards:
            raise HTTPException(409, 'Choose a card that is still available in this character.')

        affected_cards = (
            list(cards.items()) if body.target_card_id is None
            else [(body.target_card_id, cards[body.target_card_id])]
        )
        configured_limit = limit_for_role(body.role)
        effective_role_limits = {}
        for card_id, card in affected_cards:
            provider_limit = provider_limits(s, card).get(body.role)
            if not provider_limit:
                raise HTTPException(400, 'This card model or workflow does not support that reference role.')
            effective_role_limits[card_id] = effective_limit(configured_limit, provider_limit)

        remove_ids = set(body.remove_reference_ids)
        if not valid_removal_selection(reference_items, dict(affected_cards), remove_ids):
            raise HTTPException(409, 'Choose references available to the selected cards.')
        if asset_id in remove_ids:
            raise HTTPException(409, 'The image being reused cannot also be removed.')

        # Singleton replacement only removes references in the new reference's scope.
        effective_role_limit = (
            shared_role_limit(body.role, configured_limit, effective_role_limits, reference_items)
            if body.target_card_id is None else effective_role_limits[body.target_card_id]
        )
        for ref_id, reference in reference_items:
            if (reference.get('asset_id', ref_id) == asset_id and reference['role'] == body.role
                    and reference.get('card_id') == body.target_card_id):
                if remove_ids:
                    raise HTTPException(409, 'This image is already selected. Review your choices again.')
                validate_reference_change(s, project_id, ref_id)
                return {'id': ref_id, 'created': s.get(Record, ref_id).created.isoformat(), **reference}
        if effective_role_limit == 1:
            remove_ids.update(
                ref_id for ref_id, reference in reference_items
                if reference.get('role') == body.role and reference.get('card_id') == body.target_card_id
            )
        stage_reference_removals(deps, s, project, remove_ids, linked_view)

        link = Record(
            id=uuid4().hex, kind=LINK, project_id=project_id,
            body={'asset_id': asset_id, 'role': body.role, 'card_id': body.target_card_id},
        )
        s.add(link)
        deps.mark_edited(s, project_id)
        s.flush()
        validate_reference_change(s, project_id, link.id)
        s.refresh(link)
        return serialize(resolve_links(s, [link])[0])


def detach(deps: GalleryDependencies, id: str):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        a = reference_row(s, id)
        if linked_persistence._state(get(s, a.project_id, 'project')) is not None:
            raise HTTPException(409, 'Use the linked reference endpoint for this character.')
        if a.body.get('role') not in linked_persistence.REFERENCE_ROLES:
            raise HTTPException(409, 'Choose an active reference to remove.')
        linked_support.require_no_linked_dependents(s, a.project_id, a.id, 'reference')
        if a.body['role'] != 'archived': deps.mark_edited(s, a.project_id)
        remove_reference(s, a)
    return {'ok': True}


def asset_file(deps: GalleryDependencies, id: str, download: bool = False):
    with deps.session_factory() as s:
        a = get(s,id,'asset')
        if a.body['role'] == 'deleted': raise HTTPException(404, 'asset not found')
        return deps.data_dir/'assets'/a.body['path'], (safe(a.body['name'])+Path(a.body['path']).suffix) if download else None


def export_asset(deps: GalleryDependencies, id: str, body: Any = Body(...)):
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


def delete_output(deps: GalleryDependencies, id: str):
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


def delete_selected_gallery_assets(deps: GalleryDependencies, id: str, body: GalleryBatchIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        items = folder_support.selected_gallery_assets(s, id, body.asset_ids)
        deps.delete_gallery_assets(s, id, items)
        deleting = set(body.asset_ids)
        for folder in deps.scoped_folders(s, 'gallery_folder', id):
            folder.body = {**folder.body, 'item_ids': [item_id for item_id in folder.body.get('item_ids', []) if item_id not in deleting]}
    try:
        deps.cleanup_deleted_folder_assets()
    except Exception:
        logging.getLogger(__name__).exception('Could not clean up deleted gallery images')
    return {'ok': True}


def export_selected_gallery_assets(deps: GalleryDependencies, id: str, body: GalleryExportIn):
    archive_file = tempfile.TemporaryFile(mode='w+b')
    try:
        with deps.session_factory() as s:
            project = get(s, id, 'project')
            items = folder_support.selected_gallery_assets(s, id, body.asset_ids)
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
