from copy import deepcopy
from datetime import datetime, timezone
from uuid import uuid4
from sqlalchemy import update
from fastapi import HTTPException
from .db import Session, Record, records, serialize
from .domain import assemble, DEFAULT_INSTRUCTIONS, validate_graph
from .providers import validate

ACTIVE = {'queued', 'waiting', 'running', 'blocked'}
def get(s, id, kind):
    row = s.get(Record, id)
    if not row or row.kind != kind: raise HTTPException(404, f'{kind} not found')
    return row

def mark_project_edited(s, id):
    project = get(s, id, 'project')
    project.body = {**project.body, 'last_edited_at': datetime.now(timezone.utc).isoformat()}

def settings(s):
    import os
    row = s.get(Record, 'settings')
    defaults = {'instructions': DEFAULT_INSTRUCTIONS, 'comfyui_url': os.getenv('COMFYUI_URL', 'http://127.0.0.1:8188'), 'openai_model': None, 'open_character_on_startup': True, 'startup_page': None}
    return {**defaults, **deepcopy(row.body)} if row else defaults

def snapshot(s, card, source=None, feedback=''):
    project = get(s, card.project_id, 'project')
    refs = []
    counters = {'character': 0}
    for a in records(s, 'asset', project.id):
        role = a.body.get('role')
        if role not in ['source', 'character', 'style']: continue
        if role == 'source' and source: continue
        if role == 'character': counters['character'] += 1; role = f"character{counters['character']}"
        refs.append({'id': a.id, 'role': role, 'path': a.body['path']})
    if source:
        a = get(s, source, 'asset')
        if a.project_id != project.id: raise HTTPException(400, 'Source belongs to another project')
        refs.insert(0, {'id': a.id, 'role': 'source', 'path': a.body['path']})
    config = settings(s)
    wf = serialize(get(s, card.body['workflow_id'], 'workflow')) if card.body.get('workflow_id') else None
    import os
    snap = {'model': (card.body.get('model_override') or config['openai_model'] or os.getenv('OPENAI_IMAGE_MODEL') or 'gpt-image-1') if card.body['provider']=='openai' else None, 'card': deepcopy(card.body), 'project': deepcopy(project.body), 'instructions': config['instructions'],
            'prompt': assemble(config['instructions'], project.body.get('instructions', ''), card.body['prompt'], feedback),
            'references': refs, 'workflow': wf, 'comfyui_url': config['comfyui_url'], 'feedback': feedback}
    return snap

def submit(s, project_id, ids, pipeline=False):
    get(s, project_id, 'project')
    cards = records(s, 'card', project_id)
    validate_graph([serialize(c) for c in cards])
    by_id = {c.id: c for c in cards}
    chosen = set(ids)
    if chosen - by_id.keys(): raise HTTPException(400, 'Unknown card in project')
    if pipeline:
        def add_parents(id):
            parent = by_id[id].body.get('parent_id')
            if parent and parent not in chosen: chosen.add(parent); add_parents(parent)
        for id in list(chosen): add_parents(id)
    run_ids = {id: uuid4().hex for id in chosen}
    result = []
    for card in cards:
        if card.id not in chosen: continue
        snap = snapshot(s, card)
        parent = card.body.get('parent_id') if pipeline else None
        # Validate dependent source mappings before any remote execution.
        check = deepcopy(snap)
        if parent:
            check['references'] = [r for r in check['references'] if r['role'] != 'source'] + [{'role': 'source', 'path': 'pending.png'}]
        validate(check)
        row = Record(id=run_ids[card.id], kind='run', project_id=project_id, body={
            'card_id': card.id, 'title': card.body['title'], 'snapshot': snap,
            'parent_run_id': run_ids.get(parent), 'status': 'waiting' if parent else 'queued',
            'message': 'Waiting for parent result' if parent else 'Queued', 'outputs': [], 'selected': None})
        result.append(row)
    s.add_all(result); s.commit()
    return [serialize(r) for r in result]

def refresh_dependencies(s):
    for r in records(s, 'run'):
        b = deepcopy(r.body)
        if b['status'] not in {'waiting', 'blocked'} or not b.get('parent_run_id'): continue
        parent = get(s, b['parent_run_id'], 'run').body
        if parent['status'] in {'failed', 'cancelled', 'interrupted', 'blocked'}:
            b.update(status='blocked', message='Parent did not complete. Retry the parent to continue.')
        elif parent.get('selected'):
            a = get(s, parent['selected'], 'asset')
            b['snapshot']['references'] = [{'id': a.id, 'role': 'source', 'path': a.body['path']}] + [x for x in b['snapshot']['references'] if x['role'] != 'source']
            b.update(status='queued', message='Queued')
        else: continue
        r.body = b
    s.commit()
