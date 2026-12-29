'''Reference links own scope and role. Only the original asset owns the image.'''
from fastapi import HTTPException
from .db import Record, records

LINK = 'reference_link'


def resolve_links(s, links):
    if not links:
        return []
    ids = {link.body['asset_id'] for link in links}
    images = {row.id: row for row in s.query(Record).filter(
        Record.kind == 'asset', Record.id.in_(ids)
    )}
    result = []
    for link in links:
        image = images.get(link.body['asset_id'])
        if image is None or image.body.get('role') == 'deleted':
            raise HTTPException(409, 'A referenced image is missing. Reload the project.')
        # Read-only projections for the reference resolver, never added to the session.
        result.append(Record(
            id=link.id, kind=LINK, project_id=link.project_id, created=link.created,
            body={**link.body, 'path': image.body['path'], 'name': image.body.get('name') or link.body['role']},
        ))
    return result


def with_links(s, project_id, assets=None):
    if assets is None:
        assets = records(s, 'asset', project_id)
    links = resolve_links(s, records(s, LINK, project_id))
    return sorted([*assets, *links], key=lambda row: row.created.replace(tzinfo=None)) if links else assets


def reference_row(s, record_id):
    from .service import get

    row = s.get(Record, record_id)
    return get(s, record_id, LINK if row and row.kind == LINK else 'asset')


def remove_reference(s, row):
    if row.kind == LINK:
        s.delete(row)
    else:
        row.body = {**row.body, 'role': 'archived'}


def protect_linked_images(s, deleting):
    if deleting and s.query(Record.id).filter(
        Record.kind == LINK, Record.id.notin_(deleting), Record.body['asset_id'].as_string().in_(deleting)
    ).first():
        raise ValueError('This image is used by a reference. Remove the reference before deleting the image.')
