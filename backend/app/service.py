from copy import deepcopy
from datetime import datetime, timezone
from uuid import uuid4
from fastapi import HTTPException
from .reference_links import with_links
from .db import Session, Record, records, serialize, pending_runs, run_states
from .prompt_variables import render
from .domain import project_prompt, DEFAULT_INSTRUCTIONS, validate_graph
from .model_catalog import get_catalog
from .model_resolution import (
    effective_default_model,
    image_model as model_metadata,
    validate_endpoint_url,
    ProviderUnavailableError,
    ResolutionError,
    is_hidden_model,
    managed_models,
    model_preferences,
    resolve_image_model,
    uses_workflows,
    custom_provider_spec,
    is_custom_provider_id,
    IMAGE_EDITING,
    IMAGE_GENERATION,
    IMAGE_OPERATIONS,
)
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

def effective_openai_default(s):
    return effective_default_model(s, 'openai')

def settings(s):
    import os
    row = s.get(Record, 'settings')
    defaults = {'new_card_provider': 'openai', 'comfyui_workflow': None, 'prompt_target': None,
                'instructions': DEFAULT_INSTRUCTIONS, 'comfyui_url': os.getenv('COMFYUI_URL', 'http://127.0.0.1:8188'), 'openai_model': None, 'google_model': None, 'open_character_on_startup': True, 'startup_page': None, 'default_export_format': 'original', 'template_count_placement': 'right', 'sidebar_order': 'hybrid'}
    config = {**defaults, **deepcopy(row.body)} if row else defaults
    try:
        validate_endpoint_url(config['comfyui_url'], allow_non_loopback_http=True)
    except ProviderUnavailableError:
        config['comfyui_url'] = ''
    limits = get_reference_limits()
    config['reference_limits'] = {role: limits[role] for role in ROLES}
    config['total_reference_limit'] = limits['total']
    config.pop('backend_locale', None)
    if is_hidden_model(s, 'openai', config['openai_model']):
        config['openai_model'] = None
    if is_custom_provider_id(config['new_card_provider']):
        spec = custom_provider_spec(config['new_card_provider'])
        if not spec or spec.unavailable_reason or not spec.operations & IMAGE_OPERATIONS:
            config['new_card_provider'] = 'openai'
    return config

def validate_added_reference(s, result, added_id):
    """Check current capabilities only for cards consuming the new attachment."""
    from .linked_persistence import effective_references

    added = result.references.get(added_id)
    if not added or added['role'] not in ROLES:
        return
    studio_config = None
    for card_id, refs, provider in effective_references(s, result):
        if card_id is None or added_id not in refs[added['role']]:
            continue
        card = result.cards[card_id]
        provider_id = card['provider']
        if is_custom_provider_id(provider_id) and not custom_provider_spec(provider_id):
            continue
        if uses_workflows(provider_id):
            if not provider.get(added['role']):
                raise ValueError('This card workflow does not support that reference role.')
            continue
        if studio_config is None:
            studio_config = settings(s)
        model, _ = resolve_image_model(
            s,
            provider_id,
            card.get('model_override'),
            studio_settings=studio_config,
        )
        capabilities = model_metadata(provider_id, model).get('capabilities', {})
        validate_model_references(model, capabilities, sum(map(len, refs.values())))


class SnapshotInputs:
    """Read shared inputs once inside the submission transaction."""

    def __init__(self, s, project, linked_view, assets):
        self.project = project
        self.config = settings(s)
        self.references = list(linked_view.resolved.references.items()) if linked_view else [
            (a.id, a.body) for a in with_links(s, project.id, assets) if a.body.get('role') in ROLES
        ]
        self.default_models = {}
        self.workflows = {}
        self.metadata = {}

    def model(self, s, card):
        provider_id = card['provider']
        if uses_workflows(provider_id):
            return None
        if card.get('model_override'):
            return card['model_override']
        if provider_id not in self.default_models:
            resolved_model, _ = resolve_image_model(
                s, provider_id, None, studio_settings=self.config
            )
            self.default_models[provider_id] = resolved_model
        return self.default_models[provider_id]


def snapshot(s, card, source=None, feedback='', linked_view=None, *, inputs=None, allow_missing_target=False,
             pending_source=False):
    if inputs is None:
        project = get(s, card.project_id, 'project')
        inputs = SnapshotInputs(s, project, linked_view, [] if linked_view else records(s, 'asset', project.id))
    project = inputs.project
    refs = []
    counters = {'character': 0}
    reference_items = inputs.references
    config = inputs.config
    card_body = linked_view.resolved.cards[card.id] if linked_view is not None else card.body
    workflow_id = None
    if uses_workflows(card_body['provider']):
        workflow_id = card_body.get('workflow_id') or config.get('comfyui_workflow')
    if workflow_id and workflow_id not in inputs.workflows:
        if allow_missing_target and not s.get(Record, workflow_id):
            workflow_id = None
        else:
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
    provider_id = card_body['provider']
    wf = deepcopy(serialize(inputs.workflows[workflow_id])) if workflow_id else None
    custom = custom_provider_spec(provider_id)
    try:
        if custom and not card_body.get('model_override'):
            # Custom providers may configure different generation and editing models.
            model = custom.operation_models.get(IMAGE_EDITING if refs or pending_source else IMAGE_GENERATION)
        else:
            model = inputs.model(s, card_body)
    except ResolutionError:
        if not allow_missing_target:
            raise
        # An upload can still be edited with a replacement provider.
        model = None
    resolved_card = {**deepcopy(card_body), 'prompt': render(card_body)}
    snap = {'provider': provider_id, 'model': model, 'card': resolved_card, 'project': project_body, 'instructions': config['instructions'],
            'prompt': project_prompt(config['instructions'], project_body, resolved_card['prompt'], feedback),
            'references': refs, 'workflow': wf, 'feedback': feedback}
    if uses_workflows(provider_id):
        snap['comfyui_url'] = config['comfyui_url']
    if custom:
        snap['provider_info'] = dict(custom.provenance)
    if linked_view is not None:
        snap['cards'] = deepcopy(linked_view.resolved.cards)
        snap['inheritance_version'] = linked_view.version
    if model:
        meta_key = (provider_id, model)
        if meta_key not in inputs.metadata:
            inputs.metadata[meta_key] = model_metadata(provider_id, model)
        snap['model_metadata'] = deepcopy(inputs.metadata[meta_key])
        if provider_id == 'google':
            # Freeze effective options for retries even when the card inherited defaults.
            for name, field in snap['model_metadata'].get('parameters', {}).items():
                if 'default' in field:
                    resolved_card['parameters'].setdefault(name, deepcopy(field['default']))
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
        snap = snapshot(s, card, source=previous['selected'] if previous else None, linked_view=linked_view, inputs=inputs,
                        pending_source=parent in chosen)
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
