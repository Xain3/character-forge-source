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
from ..reference_limits import limit_for_role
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
    if role not in ('source', 'character', 'style'):
        return
    scopes = linked_persistence.reference_card_origins(resolved)
    target_card_id = scopes.get(scoped_asset_id)
    if scoped_asset_id is not None and target_card_id is None:
        return
    limits = linked_persistence.get_reference_limits()
    project_count = sum(
        resolved.references[asset_id].get('role') == role
        for asset_id, card_id in scopes.items()
        if card_id is None
    )
    card_ids = [target_card_id] if target_card_id is not None else list(resolved.cards)
    for card_id in card_ids:
        scoped_count = sum(
            resolved.references[asset_id].get('role') == role and scoped_card_id == card_id
            for asset_id, scoped_card_id in scopes.items()
        )
        card = resolved.cards[card_id]
        if card.get('provider') != 'comfyui' or not card.get('workflow_id'):
            continue
        workflow = s.get(Record, card['workflow_id'])
        if workflow is None or workflow.kind != 'workflow':
            continue
        mappings = workflow.body.get('mappings', {})
        workflow_limit = workflow_character_limit(mappings) if role == 'character' else (
            1 if mappings.get(role) else 0
        )
        configured_limit = limits[role]
        limit = min(workflow_limit, configured_limit) if configured_limit is not None else workflow_limit
        count = scoped_count
        if count == 0 or (role == 'character' and limit != 1):
            count += project_count
        if count > limit:
            if workflow_limit == 0:
                reason = f"has no mapping for {role}"
            else:
                reason = f"supports at most {limit} {role} references"
            raise linked_persistence.LinkedConflict(
                f"The workflow for {card['title']!r} {reason}."
            )


def validate_reference_change(s, project_id, role, *, linked, scoped_asset_id=None):
    try:
        owners = linked_persistence.descendants(s, project_id)
        owners.insert(0, project_id)
        for owner in owners:
            view = linked_persistence.read(s, owner)
            if role in ('source', 'character', 'style'):
                validate_scoped_workflow_capacity(s, view.resolved, role, scoped_asset_id=scoped_asset_id)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def upload(deps, id: str, data, filename, role, expected_version, remove_reference_ids=None):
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
            reference_items = (
                list(linked_view.resolved.references.items())
                if linked_view is not None
                else [(asset.id, asset.body) for asset in records(s, 'asset', id)
                      if asset.body.get('role') in linked_persistence.REFERENCE_ROLES]
            )
            card_view = linked_persistence.project_cards(s, id, linked_view)[0] if linked_view else None
            cards = card_view.resolved.cards if card_view else {
                card.id: card.body for card in records(s, 'card', id)
            }
            candidates = {}
            for card_id in cards:
                candidates.update(effective_references_for_card(
                    s, reference_items, card_id, cards[card_id], linked_persistence.get_reference_limits()
                ))
            if not cards:
                candidates.update(
                    (reference_id, reference)
                    for reference_id, reference in reference_items
                    if reference.get('card_id') is None
                )
            remove_ids = set(remove_reference_ids or [])
            if not remove_ids.issubset(candidates):
                raise HTTPException(409, 'Choose references that are currently used by this character.')
            remove_reference_selection(deps, s, id, remove_ids, linked_view)
            role_limit = limit_for_role(role)
            if not linked and not cards and role_limit is not None and role_limit != 1:
                count = sum(reference.get('role') == role and reference.get('card_id') is None
                            and reference_id not in remove_ids
                            for reference_id, reference in reference_items)
                if count >= role_limit:
                    raise ValueError(f'The {role} reference limit ({role_limit}) has been reached.')
            if role in ('source', 'character', 'style') and cards:
                card_limits = [
                    linked_persistence._card_reference_limit(s, card, role, role_limit)
                    for card in cards.values()
                ]
                configured_card_limits = [limit for limit in card_limits if limit is not None]
                role_limit = min(configured_card_limits) if configured_card_limits else None
            if role_limit == 1:
                current_items = (
                    list(linked_persistence.read(s, id).resolved.references.items())
                    if linked else [(asset.id, asset.body) for asset in records(s, 'asset', id)
                                    if asset.body.get('role') in linked_persistence.REFERENCE_ROLES]
                )
                automatic = [
                    ref_id for ref_id, reference in current_items
                    if reference.get('role') == role and reference.get('card_id') is None
                ]
                remove_reference_selection(deps, s, id, automatic, linked_view)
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


def effective_references_for_card(s, references, card_id, card, limits):
    applicable = [
        (ref_id, reference)
        for ref_id, reference in references
        if reference.get('card_id') in (None, card_id)
    ]
    effective = []
    for role in ('source', 'character', 'style'):
        general = [(ref_id, reference) for ref_id, reference in applicable
                   if reference.get('role') == role and reference.get('card_id') is None]
        scoped = [(ref_id, reference) for ref_id, reference in applicable
                  if reference.get('role') == role and reference.get('card_id') == card_id]
        card_limit = linked_persistence._card_reference_limit(s, card, role, limits[role])
        if role in ('source', 'style') or card_limit == 1:
            effective.extend(scoped if scoped else general)
        else:
            effective.extend(general)
            effective.extend(scoped)
    return effective


def remove_reference_selection(deps, s, project_id, reference_ids, linked_view):
    for reference_id in sorted(set(reference_ids)):
        row = s.get(Record, reference_id)
        if row is not None and row.kind == 'asset' and row.project_id == project_id:
            deps.require_no_linked_dependents(s, project_id, row.id, 'reference')
            row.body = {**row.body, 'role': 'archived'}
            continue
        if linked_view is not None and reference_id in linked_view.resolved.references:
            try:
                current_version = linked_persistence.read(s, project_id).version
                linked_persistence.set_item_hidden(
                    s, project_id, current_version, 'references', reference_id, hidden=True
                )
            except linked_persistence.LinkedConflict as exc:
                raise HTTPException(409, str(exc)) from exc
            continue
        raise HTTPException(409, 'A selected reference is no longer available.')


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
        if body.target_card_id is None and not cards:
            raise HTTPException(409, 'Create a card before adding a project reference.')
        if body.target_card_id is not None and body.target_card_id not in cards:
            raise HTTPException(409, 'Choose a card that is still available in this character.')

        affected_cards = (
            list(cards.items()) if body.target_card_id is None
            else [(body.target_card_id, cards[body.target_card_id])]
        )
        limits = linked_persistence.get_reference_limits()
        effective_role_limits = []
        for card_id, card in affected_cards:
            if card.get('provider') == 'comfyui':
                workflow_id = card.get('workflow_id')
                workflow = get(s, workflow_id, 'workflow') if workflow_id else None
                mappings = workflow.body.get('mappings', {}) if workflow else {}
                roles = {role for role in ('source', 'style') if mappings.get(role)}
                workflow_role_limit = (
                    workflow_character_limit(mappings)
                    if body.role == 'character'
                    else 1 if mappings.get(body.role) else 0
                )
                if workflow_character_limit(mappings):
                    roles.add('character')
            elif card.get('provider') == 'openai':
                model_id = card.get('model_override') or settings(s).get('openai_model') or effective_openai_default(s)
                editable = model_metadata('openai', model_id).get('capabilities', {}).get('image_editing')
                roles = {'source', 'character', 'style'} if editable else set()
                workflow_role_limit = 3 if body.role == 'character' else 1
            else:
                roles = set()
                workflow_role_limit = 0
            if body.role not in roles:
                raise HTTPException(400, 'This card model or workflow does not support that reference role.')
            configured_limit = limits[body.role]
            effective_role_limits.append(
                min(configured_limit, workflow_role_limit)
                if configured_limit is not None
                else workflow_role_limit
            )
        effective_role_limit = min(effective_role_limits) if effective_role_limits else 0

        reference_items = (
            list(linked_view.resolved.references.items())
            if linked_view is not None
            else [(asset.id, asset.body) for asset in records(s, 'asset', project_id)
                  if asset.body.get('role') in linked_persistence.REFERENCE_ROLES]
        )
        if body.target_card_id is None:
            candidates = {}
            for card_id in cards:
                candidates.update(effective_references_for_card(
                    s, reference_items, card_id, cards[card_id], limits
                ))
            if not cards:
                candidates.update(
                    (reference_id, reference)
                    for reference_id, reference in reference_items
                    if reference.get('card_id') is None
                )
        else:
            candidates = dict(effective_references_for_card(
                s, reference_items, body.target_card_id, cards[body.target_card_id], limits
            ))
        remove_ids = set(body.remove_reference_ids)
        if not remove_ids.issubset(candidates):
            raise HTTPException(409, 'Choose references that are currently used by the selected cards.')
        if asset_id in remove_ids:
            raise HTTPException(409, 'The image being reused cannot also be removed.')

        remove_reference_selection(deps, s, project_id, remove_ids, linked_view)

        # A role with a single slot keeps its established replace-on-select
        # behavior. Card-scoped references shadow project-wide references for
        # that card; removing the shared reference would affect other cards.
        role_limit = effective_role_limit
        if role_limit == 1:
            current_items = (
                list(linked_persistence.project_cards(
                    s, project_id, linked_persistence.read(s, project_id)
                )[0].resolved.references.items())
                if linked else [(asset.id, asset.body) for asset in records(s, 'asset', project_id)
                                if asset.body.get('role') in linked_persistence.REFERENCE_ROLES]
            )
            if body.target_card_id is None:
                automatic = [
                    ref_id for ref_id, reference in current_items
                    if reference.get('role') == body.role and reference.get('card_id') is None
                ]
            else:
                automatic = [
                    ref_id for ref_id, reference in current_items
                    if reference.get('role') == body.role
                    and reference.get('card_id') == body.target_card_id
                ]
            for reference_id in automatic:
                if reference_id not in remove_ids:
                    remove_reference_selection(deps, s, project_id, [reference_id], linked_view)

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
        validate_reference_change(
            s, project_id, body.role, linked=linked,
            scoped_asset_id=reused.id if body.target_card_id is not None else None,
        )
        return serialize(reused)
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
