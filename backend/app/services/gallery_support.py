"""Shared operations used by related feature services."""
import hashlib
import json
from fastapi import HTTPException
from ..reference_links import protect_linked_images
from .. import linked_persistence
from ..db import Record, records
from ..service import ACTIVE, get
from .folder_support import retains_asset_file
from .linked_support import character_summary, linked_dependents
from .dependencies import GalleryDependencies

def gallery_folder_membership_version(folders):
    value = sorted(
        ({'id': folder.id, 'name': folder.body.get('name'), 'item_ids': list(folder.body.get('item_ids', []))}
         for folder in folders), key=lambda folder: folder['id'],
    )
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def reviewed_gallery_delete_context(deps: GalleryDependencies, s, project_id, asset_ids, folder_review):
    project = get(s, project_id, 'project')
    view = linked_persistence.read(s, project_id)
    local = {asset.id: asset for asset in records(s, 'asset', project_id)}
    selected = []
    for asset_id in asset_ids:
        reference = view.resolved.references.get(asset_id)
        asset = s.get(Record, asset_id, populate_existing=True)
        if reference is not None and reference.get('role') == 'source' and asset is not None and asset.kind == 'asset':
            selected.append(asset)
            continue
        asset = local.get(asset_id)
        if asset is None or asset.body.get('role') not in ('output', 'finished'):
            raise HTTPException(409, 'An image is no longer available in this gallery. Review your choices again.')
        selected.append(asset)

    folder_version = None
    if folder_review is not None:
        folder = deps.folder_by_id(s, 'gallery_folder', project_id, folder_review.folder_id)
        folders = deps.scoped_folders(s, 'gallery_folder', project_id)
        folder_version = gallery_folder_membership_version(folders)
        members = set(folder.body.get('item_ids', []))
        shared = members & {item_id for other in folders if other.id != folder.id for item_id in other.body.get('item_ids', [])}
        deleting, retaining = set(folder_review.delete_item_ids), set(folder_review.retain_item_ids)
        if (set(folder_review.expected_members) != members or set(folder_review.expected_shared) != shared
                or deleting & retaining or deleting | retaining != members or set(asset_ids) != deleting):
            raise HTTPException(409, 'The folder contents changed. Review your choices again.')
        if folder_review.expected_version is not None and folder_review.expected_version != folder_version:
            raise HTTPException(409, 'Folder memberships changed. Review your choices again.')
    return project, view, selected, folder_version


def preview_gallery_delete(deps: GalleryDependencies, s, project_id, asset_ids, folder_review):
    _, view, selected, folder_version = reviewed_gallery_delete_context(deps, s, project_id, asset_ids, folder_review)
    child_ids = linked_persistence.descendants(s, project_id)
    owners = [project_id, *child_ids]
    views = {owner: view if owner == project_id else linked_persistence.read(s, owner) for owner in owners}
    direct = [owner for owner in child_ids
              if linked_persistence._state(get(s, owner, 'project'))['parent_id'] == project_id]
    references = []
    for asset in selected:
        if asset.body.get('role') != 'source':
            continue
        references.append({
            'id': asset.id,
            'name': asset.body.get('name') or 'Reference',
            'role': asset.body['role'],
            'branches': [
                {**character_summary(get(s, child, 'project')),
                 'visible': asset.id in views[child].resolved.references,
                 'descendants': [character_summary(get(s, owner, 'project'))
                                 for owner in [child, *linked_persistence.descendants(s, child)]]}
                for child in direct
            ],
        })
    return {
        'references': references,
        'versions': {owner: views[owner].version for owner in owners},
        'dependents': linked_dependents(s, project_id),
        'folder_version': folder_version,
    }


def validate_reference_asset_deletion(data_dir, s, project_id, items, deleting_ids):
    deleting = set(deleting_ids)
    protect_linked_images(s, deleting)
    all_assets = records(s, 'asset')
    all_runs = records(s, 'run')
    runs = records(s, 'run', project_id)
    asset_dir = data_dir / 'assets'
    for item in items:
        if item.project_id != project_id:
            continue
        path = item.body.get('path')
        if not isinstance(path, str) or not path or (asset_dir / path).resolve().parent != asset_dir.resolve():
            raise ValueError('Invalid reference path.')
        if any(any(ref.get('id') == item.id or ref.get('path') == path
                   for ref in (run.body.get('snapshot') or {}).get('references', [])) for run in all_runs):
            raise ValueError('This image is used by a saved generation and cannot be deleted.')
        if any(run.body.get('selected') == item.id and any(
            child.body.get('parent_run_id') == run.id
            and (child.body.get('status') in ACTIVE or child.body.get('worker_in_flight'))
            for child in runs
        ) for run in runs):
            raise ValueError('This image is needed by a pending dependent generation.')
        if any(other.id not in deleting and retains_asset_file(other, path) for other in all_assets):
            raise ValueError('This image file is used by another asset and cannot be deleted.')
