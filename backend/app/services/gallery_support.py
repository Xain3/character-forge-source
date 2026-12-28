"""Shared operations used by related feature services."""
import hashlib
import json
from fastapi import HTTPException
from .. import linked_persistence
from ..db import Record
from ..service import get
from .linked_support import dependent_summaries
from .dependencies import GalleryDependencies

def gallery_folder_membership_version(folders):
    value = sorted(
        ({'id': folder.id, 'name': folder.body.get('name'), 'item_ids': list(folder.body.get('item_ids', []))}
         for folder in folders), key=lambda folder: folder['id'],
    )
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def reviewed_gallery_delete_context(deps: GalleryDependencies, s, project_id, asset_ids, folder_review):
    project = get(s, project_id, 'project')
    family = linked_persistence.read_family(s, project_id)
    view = family.views[project_id]
    assets = {asset.id: asset for asset in s.query(Record).filter(
        Record.kind == 'asset', Record.id.in_(asset_ids)
    )}
    selected = []
    for asset_id in asset_ids:
        reference = view.resolved.references.get(asset_id)
        asset = assets.get(asset_id)
        if reference is not None and reference.get('role') == 'source' and asset is not None:
            selected.append(asset)
            continue
        if asset is None or asset.project_id != project_id or asset.body.get('role') not in ('output', 'finished'):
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
    return project, family, selected, folder_version


def preview_gallery_delete(deps: GalleryDependencies, s, project_id, asset_ids, folder_review):
    _, family, selected, folder_version = reviewed_gallery_delete_context(deps, s, project_id, asset_ids, folder_review)
    dependents = dependent_summaries(s, list(family.views)[1:])
    summaries = {item['id']: item for item in dependents}
    references = []
    for asset in selected:
        if asset.body.get('role') != 'source':
            continue
        references.append({
            'id': asset.id,
            'name': asset.body.get('name') or 'Reference',
            'role': asset.body['role'],
            'branches': [
                {**summaries[child],
                 'visible': asset.id in family.views[child].resolved.references,
                 'descendants': [summaries[owner] for owner in owners]}
                for child, owners in family.branches.items()
            ],
        })
    return {
        'references': references,
        'versions': family.versions,
        'dependents': dependents,
        'folder_version': folder_version,
    }
