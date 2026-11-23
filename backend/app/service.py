from copy import deepcopy
from datetime import datetime, timezone
from uuid import uuid4
from sqlalchemy import update
from fastapi import HTTPException
from .db import Session, Record, records, serialize
from .domain import assemble, DEFAULT_INSTRUCTIONS, validate_graph
from .model_catalog import get_catalog, model_metadata
from .providers import validate

ACTIVE = {'queued', 'waiting', 'running', 'blocked'}
def get(s, id, kind):
    row = s.get(Record, id)
    if not row or row.kind != kind: raise HTTPException(404, f'{kind} not found')
    return row

def mark_project_edited(s, id):
    project = get(s, id, 'project')
    project.body = {**project.body, 'last_edited_at': datetime.now(timezone.utc).isoformat()}

def model_preferences(s):
    row = s.get(Record, 'model_preferences')
    return deepcopy(row.body['models']) if row else []

def managed_models(s, provider_id):
    catalog = get_catalog()['providers'][provider_id]
    preferences = [item for item in model_preferences(s) if item['provider'] == provider_id]
    by_id = {model['id']: deepcopy(model) for model in catalog['models']}
    ordered_ids = [item['model_id'] for item in preferences if item['model_id'] in by_id]
    ordered_ids += [model['id'] for model in catalog['models'] if model['id'] not in ordered_ids]
    overrides = {item['model_id']: item for item in preferences}
    result = []
    for model_id in ordered_ids:
        model = by_id[model_id]
        preference = overrides.get(model_id)
        model['alias'] = preference['alias'] if preference else ''
        if preference:
            model['active'] = preference['active']
        result.append(model)
    return result

def is_hidden_model(s, provider_id, model_id):
    return any(model['id'] == model_id and not model['active'] for model in managed_models(s, provider_id))

def effective_openai_default(s):
    import os
    env_model = os.getenv('OPENAI_IMAGE_MODEL')
    if env_model and not is_hidden_model(s, 'openai', env_model):
        return env_model
    models = managed_models(s, 'openai')
    configured = get_catalog()['providers']['openai'].get('default_model')
    if configured and not is_hidden_model(s, 'openai', configured):
        return configured
    active = next((model['id'] for model in models if model['active']), None)
    if not active:
        raise ValueError('At least one OpenAI model must be active.')
    return active

def settings(s):
    import os
    row = s.get(Record, 'settings')
    defaults = {'instructions': DEFAULT_INSTRUCTIONS, 'comfyui_url': os.getenv('COMFYUI_URL', 'http://127.0.0.1:8188'), 'openai_model': None, 'open_character_on_startup': True, 'startup_page': None}
    config = {**defaults, **deepcopy(row.body)} if row else defaults
    if is_hidden_model(s, 'openai', config['openai_model']):
        config['openai_model'] = None
    return config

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
    model = (card.body.get('model_override') or config['openai_model'] or effective_openai_default(s)) if card.body['provider']=='openai' else None
    snap = {'model': model, 'card': deepcopy(card.body), 'project': deepcopy(project.body), 'instructions': config['instructions'],
            'prompt': assemble(config['instructions'], project.body.get('instructions', ''), card.body['prompt'], feedback),
            'references': refs, 'workflow': wf, 'comfyui_url': config['comfyui_url'], 'feedback': feedback}
    if model:
        snap['model_metadata'] = model_metadata('openai', model)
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
