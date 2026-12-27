from copy import deepcopy
from datetime import datetime, timezone
from uuid import uuid4
from fastapi import HTTPException
from .reference_links import with_links
from .db import Session, Record, records, serialize, pending_runs, run_states
from .prompt_variables import render
from .domain import project_prompt, DEFAULT_INSTRUCTIONS, validate_graph
from .model_catalog import get_catalog, model_metadata
from .providers import validate
from .reference_limits import ROLES, effective_limit, get_reference_limits, provider_limits, replaces_shared, total_reference_limit, validate_model_references

ACTIVE = {'queued', 'waiting', 'running', 'blocked'}
def get(s, id, kind):
    row = s.get(Record, id, populate_existing=True)
    if not row or row.kind != kind: raise HTTPException(404, f'{kind} not found')
    if kind == 'project':
        project = row
    elif row.project_id:
        project = s.get(Record, row.project_id, populate_existing=True)
    else:
        project = None
    if project and project.body.get('trashed_at'): raise HTTPException(404, f'{kind} not found')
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
    defaults = {'instructions': DEFAULT_INSTRUCTIONS, 'comfyui_url': os.getenv('COMFYUI_URL', 'http://127.0.0.1:8188'), 'openai_model': None, 'open_character_on_startup': True, 'startup_page': None, 'default_export_format': 'original', 'template_count_placement': 'right', 'sidebar_order': 'hybrid'}
    config = {**defaults, **deepcopy(row.body)} if row else defaults
    limits = get_reference_limits()
    config['reference_limits'] = {role: limits[role] for role in ROLES}
    config['total_reference_limit'] = limits['total']
    config.pop('backend_locale', None)
    if is_hidden_model(s, 'openai', config['openai_model']):
        config['openai_model'] = None
    return config

def validate_added_reference(s, result, added_id):
    """Check current capabilities only for cards consuming the new attachment."""
    from .linked_persistence import effective_references

    added = result.references.get(added_id)
    if not added or added['role'] not in ROLES:
        return
    default_model = None
    for card_id, refs, provider in effective_references(s, result):
        if card_id is None or added_id not in refs[added['role']]:
            continue
        card = result.cards[card_id]
        if card['provider'] != 'openai':
            if not provider.get(added['role']):
                raise ValueError('This card workflow does not support that reference role.')
            continue
        model = card.get('model_override')
        if not model:
            if not default_model:
                default_model = settings(s)['openai_model'] or effective_openai_default(s)
            model = default_model
        capabilities = model_metadata('openai', model).get('capabilities', {})
        validate_model_references(model, capabilities, sum(map(len, refs.values())))


class SnapshotInputs:
    """Read shared inputs once inside the submission transaction."""

    def __init__(self, s, project, linked_view, assets):
        self.project = project
        self.config = settings(s)
        self.references = list(linked_view.resolved.references.items()) if linked_view else [
            (a.id, a.body) for a in with_links(s, project.id, assets) if a.body.get('role') in ROLES
        ]
        self.default_model = self.config['openai_model']
        self.workflows = {}
        self.metadata = {}

    def model(self, s, card):
        if card['provider'] != 'openai':
            return None
        if card.get('model_override'):
            return card['model_override']
        if not self.default_model:
            self.default_model = effective_openai_default(s)
        return self.default_model


def snapshot(s, card, source=None, feedback='', linked_view=None, *, inputs=None):
    if inputs is None:
        project = get(s, card.project_id, 'project')
        inputs = SnapshotInputs(s, project, linked_view, [] if linked_view else records(s, 'asset', project.id))
    project = inputs.project
    refs = []
    counters = {'character': 0}
    reference_items = inputs.references
    config = inputs.config
    card_body = linked_view.resolved.cards[card.id] if linked_view is not None else card.body
    workflow_id = card_body.get('workflow_id')
    if workflow_id and workflow_id not in inputs.workflows:
        inputs.workflows[workflow_id] = get(s, workflow_id, 'workflow')
    character_limit = effective_limit(config['reference_limits']['character'], provider_limits(s, card_body).get('character'))
    scoped_overrides = {
        asset.get('role')
        for _, asset in reference_items
        if asset.get('card_id') == card.id and replaces_shared(asset.get('role'), character_limit)
    }
    for asset_id, asset in reference_items:
        role = asset.get('role')
        if role not in ROLES: continue
        target_card_id = asset.get('card_id')
        if target_card_id not in (None, card.id): continue
        if target_card_id is None and role in scoped_overrides: continue
        if role == 'source' and source: continue
        if role == 'character': counters['character'] += 1; role = f"character{counters['character']}"
        reference = {'id': asset_id, 'role': role, 'path': asset['path']}
        if 'asset_id' in asset:
            reference.update(id=asset['asset_id'], reference_id=asset_id, card_id=target_card_id)
        elif asset.get('origin_asset_id'):
            reference['source_asset_id'] = asset['origin_asset_id']
        refs.append(reference)
    if source:
        a = get(s, source, 'asset')
        if a.project_id != project.id: raise HTTPException(400, 'Source belongs to another project')
        refs.insert(0, {'id': a.id, 'role': 'source', 'path': a.body['path']})
    project_body = deepcopy(project.body)
    if linked_view is not None:
        project_body.update(linked_view.resolved.fields)
    wf = deepcopy(serialize(inputs.workflows[workflow_id])) if workflow_id else None
    model = inputs.model(s, card_body)
    resolved_card = {**deepcopy(card_body), 'prompt': render(card_body)}
    snap = {'model': model, 'card': resolved_card, 'project': project_body, 'instructions': config['instructions'],
            'prompt': project_prompt(config['instructions'], project_body, resolved_card['prompt'], feedback),
            'references': refs, 'workflow': wf, 'comfyui_url': config['comfyui_url'], 'feedback': feedback}
    if linked_view is not None:
        snap['cards'] = deepcopy(linked_view.resolved.cards)
        snap['inheritance_version'] = linked_view.version
    if model:
        if model not in inputs.metadata:
            inputs.metadata[model] = model_metadata('openai', model)
        snap['model_metadata'] = deepcopy(inputs.metadata[model])
    return snap

def validate_submission(snapshot):
    # A parent result or revision can introduce a source after reference selection.
    maximum = total_reference_limit()
    if maximum is not None and len(snapshot['references']) > maximum:
        raise ValueError(f'Use at most {maximum} reference images, including the source image.')
    validate(snapshot)


def submit(s, project_id, ids, pipeline=False, missing_only=False, new_series=False):
    s.connection().exec_driver_sql('BEGIN IMMEDIATE')
    s.expire_all()
    project = get(s, project_id, 'project')
    linked_view = None
    if project.body.get('variant', {}).get('mode') == 'linked':
        from .linked_persistence import LinkedConflict, project_cards, read
        from types import SimpleNamespace
        try:
            linked_view, _ = project_cards(s, project_id, read(s, project_id))
        except LinkedConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        cards = [SimpleNamespace(id=card_id, project_id=project_id, body=body)
                 for card_id, body in linked_view.resolved.cards.items()]
    else:
        cards = records(s, 'card', project_id)
        validate_graph([serialize(c) for c in cards])
    by_id = {c.id: c for c in cards}
    chosen = set(ids)
    if chosen - by_id.keys(): raise HTTPException(400, 'Unknown card in project')
    if missing_only and not pipeline: raise HTTPException(400, 'Running missing cards requires a pipeline')
    existing = {}
    previous_runs = run_states(s, project_id)
    assets = records(s, 'asset', project_id) if not linked_view or missing_only else []
    inputs = SnapshotInputs(s, project, linked_view, assets)
    if missing_only:
        for asset in assets:
            run = previous_runs.get(asset.body.get('run_id'))
            if run and asset.id in run.get('outputs', []):
                existing[run['card_id']] = run
        chosen -= existing.keys()
    if pipeline:
        def add_parents(id):
            parent = by_id[id].body.get('parent_id')
            if parent and parent not in chosen and parent not in existing:
                chosen.add(parent); add_parents(parent)
        for id in list(chosen): add_parents(id)
    run_ids = {id: uuid4().hex for id in chosen}
    latest_series = {run['card_id']: run.get('series_id') for run in previous_runs.values()}
    result = []
    for card in cards:
        if card.id not in chosen: continue
        parent = card.body.get('parent_id') if pipeline else None
        previous = existing.get(parent) if parent and parent not in chosen else None
        if previous and not previous.get('selected'):
            raise HTTPException(400, f"Select a result for {by_id[parent].body['title']} in the gallery before running its dependent card.")
        snap = snapshot(s, card, source=previous['selected'] if previous else None, linked_view=linked_view, inputs=inputs)
        # Validate dependent source mappings before any remote execution.
        check = snap.copy()
        if parent in chosen:
            check['references'] = [r for r in check['references'] if r['role'] != 'source'] + [{'role': 'source', 'path': 'pending.png'}]
        validate_submission(check)
        row = Record(id=run_ids[card.id], kind='run', project_id=project_id, body={
            'card_id': card.id, 'title': card.body['title'], 'snapshot': snap,
            'parent_run_id': run_ids.get(parent), 'status': 'waiting' if parent in chosen else 'queued',
            'message': 'Waiting for parent result' if parent in chosen else 'Queued', 'outputs': [], 'selected': None,
            'series_id': run_ids[card.id] if new_series else latest_series.get(card.id)})
        result.append(row)
        main = s.get(Record, 'card-preview-' + card.id)
        if main: s.delete(main)
        if new_series:
            outputs = [output for run in previous_runs.values() if run['card_id'] == card.id for output in run.get('outputs', [])]
            cleared = s.get(Record, 'cleared-preview-' + card.id)
            data = {'card_id': card.id, 'output_ids': outputs}
            if cleared: cleared.body = data
            else: s.add(Record(id='cleared-preview-' + card.id, kind='cleared_preview', project_id=project_id, body=data))
            mark_project_edited(s, project_id)
    s.add_all(result); s.commit()
    return [serialize(r) for r in result]

def refresh_dependencies(s, candidates=None):
    projects = {}
    for r in candidates if candidates is not None else pending_runs(s).all():
        b = r.body
        if b['status'] not in {'waiting', 'blocked'} or not b.get('parent_run_id'):
            continue
        if r.project_id not in projects:
            projects[r.project_id] = s.get(Record, r.project_id, populate_existing=True)
        project = projects[r.project_id]
        if not project or project.body.get('trashed_at'):
            continue
        b = deepcopy(b)
        parent = get(s, b['parent_run_id'], 'run').body
        if parent['status'] in {'failed', 'cancelled', 'interrupted', 'blocked'}:
            b.update(status='blocked', message='Parent did not complete. Retry the parent to continue.')
        elif parent.get('selected'):
            a = get(s, parent['selected'], 'asset')
            b['snapshot']['references'] = [{'id': a.id, 'role': 'source', 'path': a.body['path']}] + [x for x in b['snapshot']['references'] if x['role'] != 'source']
            b.update(status='queued', message='Queued')
        else: continue
        r.body = b
