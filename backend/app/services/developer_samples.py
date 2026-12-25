"""Seed and remove the developer sample character catalog."""
import hashlib
import json
import re
from pathlib import Path

from fastapi import HTTPException

from ..db import Record, records
from ..character_markers import new_marker
from ..domain import CardIn, ProjectIn
from ..service import ACTIVE

DEVELOPER_SAMPLE_PREFIX = 'developer-sample-'

def developer_sample_definitions():
    with (Path(__file__).parent.parent / 'developer_sample_characters.json').open(encoding='utf-8') as source:
        samples = json.load(source)
    if (not isinstance(samples, list) or len(samples) != 10
            or any(not isinstance(item, dict) or not isinstance(item.get('id'), str)
                   or not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', item['id']) for item in samples)
            or len({item['id'] for item in samples}) != len(samples)):
        raise HTTPException(500, 'The developer sample character catalog must contain exactly 10 entries.')
    return samples


def developer_sample_ids(samples):
    return [DEVELOPER_SAMPLE_PREFIX + item['id'] for item in samples]


def developer_sample_asset_path(data_dir, name):
    if not isinstance(name, str) or Path(name).name != name:
        raise HTTPException(500, 'A developer sample character references an invalid asset path.')
    asset_dir = data_dir / 'assets'
    path = asset_dir / name
    if path.resolve().parent != asset_dir.resolve():
        raise HTTPException(500, 'A developer sample character references an invalid asset path.')
    return path


def developer_sample_state(projects):
    ordered = sorted(projects, key=lambda row: row.id)
    version = hashlib.sha256(json.dumps([(row.id, row.created.isoformat()) for row in ordered]).encode()).hexdigest()
    return {'project_ids': [row.id for row in ordered], 'version': version}


def developer_sample_status(session_factory):
    ids = set(developer_sample_ids(developer_sample_definitions()))
    with session_factory() as s:
        projects = [row for row in s.query(Record).filter(Record.id.in_(ids)).all() if row.kind == 'project']
        state = developer_sample_state(projects)
    return {'seeded': bool(projects), 'count': len(projects), 'total': len(ids), **state}


def toggle_developer_samples(session_factory, data_dir, scoped_folders, mark_project_edited, require_no_linked_dependents, body):
    samples = developer_sample_definitions()
    ids = developer_sample_ids(samples)
    files = set()
    removed_count = 0
    seeded = False
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        projects = []
        for id in ids:
            row = s.get(Record, id, populate_existing=True)
            if row is not None and row.kind != 'project':
                raise HTTPException(409, 'A developer sample character ID is already in use.')
            if row is not None:
                projects.append(row)
        if body.expected_version != developer_sample_state(projects)['version'] or (body.action == 'seed') == bool(projects):
            raise HTTPException(409, 'Sample characters changed. Close and reopen Developer tools, then try again.')
        if body.action == 'remove':
            project_ids = {row.id for row in projects}
            for project in projects:
                require_no_linked_dependents(s, project.id)
            children = s.query(Record).filter(Record.project_id.in_(project_ids)).all()
            runs = [row for row in children if row.kind == 'run']
            if any(run.body.get('status') in ACTIVE or run.body.get('worker_in_flight') for run in runs):
                raise HTTPException(409, 'Cancel or finish active runs before removing developer sample characters.')
            remaining_assets = [row for row in records(s, 'asset') if row.project_id not in project_ids]
            remaining_runs = [row for row in records(s, 'run') if row.project_id not in project_ids]
            retained_paths = {row.body.get('path') for row in remaining_assets}
            for run in remaining_runs:
                retained_paths.update(ref.get('path') for ref in (run.body.get('snapshot') or {}).get('references', []))
                retained_paths.add(run.body.get('preview'))
            for row in children:
                if row.kind == 'asset' and row.body.get('path'):
                    if row.body['path'] not in retained_paths:
                        files.add(developer_sample_asset_path(data_dir, row.body['path']))
                elif row.kind == 'run' and row.body.get('preview'):
                    if row.body['preview'] not in retained_paths:
                        files.add(developer_sample_asset_path(data_dir, row.body['preview']))
                s.delete(row)
            for folder in scoped_folders(s, 'character_folder', None):
                folder.body = {**folder.body, 'item_ids': [item_id for item_id in folder.body.get('item_ids', []) if item_id not in project_ids]}
            for project in projects:
                s.delete(project)
            removed_count = len(projects)
        else:
            if len(set(ids)) != len(ids):
                raise HTTPException(500, 'The developer sample character catalog contains duplicate IDs.')
            seeded = True
            for sample in samples:
                project = Record(id=DEVELOPER_SAMPLE_PREFIX + sample['id'], kind='project',
                                 body={**ProjectIn(name=sample['name'], instructions=sample['instructions']).model_dump(),
                                       'marker': new_marker(s)})
                s.add(project)
                s.flush()
                mark_project_edited(s, project.id)
                for card in sample['cards']:
                    s.add(Record(kind='card', project_id=project.id, body=CardIn.model_validate(card).model_dump()))
            s.flush()
            projects = [s.get(Record, id) for id in ids]
        state = developer_sample_state(projects if seeded else [])
    for path in files:
        path.unlink(missing_ok=True)
    count = len(samples) if seeded else 0
    changed = len(samples) if seeded else removed_count
    return {'seeded': seeded, 'count': count, 'changed': changed, 'total': len(samples), **state}


