import asyncio
import io
import hashlib
import json
import logging
import os
import re
import shutil
import tempfile
import zipfile
from copy import deepcopy
from contextlib import asynccontextmanager, nullcontext
from datetime import datetime, timezone
from uuid import uuid4
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote
from fastapi import FastAPI, UploadFile, File, Form, HTTPException, Request, Body
from fastapi.responses import FileResponse, StreamingResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageDraw, ImageOps, ImageColor
from pydantic import Field, ValidationError, field_validator
from .image_export import ExportSettings, ImageExportError, ImageExportBusy, export_image
from .db import Session, Record, records, serialize, DATA, ROOT
from .domain import (
    BatchCardsIn,
    BatchExportOptionsIn,
    BatchSaveCardsIn,
    BatchSaveReviewIn,
    BatchTagIn,
    BatchTemplateIn,
    BuiltinPresetMutationIn,
    CardEditIn,
    CardExportOptionsIn,
    CardIn,
    LinkedCardCreateIn,
    LinkedCardEditIn,
    CharacterCoverIn,
    ClearPreviewIn,
    DeveloperSamplesToggleIn,
    DuplicateProjectIn,
    IndependentVariantIn,
    LinkedDetachIn,
    ArchivedCardActionIn,
    LinkedItemVisibilityIn,
    LinkedFieldOperationIn,
    LinkedClearIn,
    FinishIn,
    FolderDeleteIn,
    GalleryDeleteApplyIn,
    GalleryDeletePreviewIn,
    FolderMembershipIn,
    FolderNameIn,
    GalleryBatchIn,
    GalleryExportIn,
    HistoryVisibilityIn,
    MainImageIn,
    ModelPreferencesIn,
    PresetArchiveIn,
    PresetCleanupIn,
    PresetUpdateIn,
    PreserveReferenceChoiceIn,
    PrimitivePresetIn,
    PrimitivePresetRevisionIn,
    ProjectExportIn,
    ProjectIn,
    ProjectInstructionsIn,
    ProjectNameIn,
    RevisionIn,
    RunIn,
    SavedAddIn,
    SavedCardIn,
    SavedDraftIn,
    SavedRestoreIn,
    SavedRevisionIn,
    SettingsIn,
    Strict,
    TemplateApplyIn,
    TemplateDraftIn,
    TemplateIn,
    TemplateSavedCardsIn,
    TemplateUpdateIn,
    WorkflowIn,
    assemble,
    validate_graph,
)
from .service import ACTIVE, get, settings, submit, mark_project_edited, managed_models, effective_openai_default, is_hidden_model, model_preferences
from . import providers, saved_cards as library, preset_updates, builtin_presets, character_variants, linked_lifecycle, linked_persistence
from .model_catalog import get_catalog, parameter_definitions
from .config import developer_mode_enabled, load_config

@asynccontextmanager
async def lifespan(app):
    from alembic.config import Config
    from alembic import command
    app.state.language_config = load_config()
    app.state.developer_mode = developer_mode_enabled()
    command.upgrade(Config(str(ROOT / 'backend' / 'alembic.ini')), 'head')
    cleanup_incomplete_project_copies()
    cleanup_deleted_folder_assets()
    yield
app = FastAPI(title='Character Forge', lifespan=lifespan)

@app.exception_handler(ValueError)
async def invalid(request, exc):
    from fastapi.responses import JSONResponse
    return JSONResponse(status_code=400, content={'detail': str(exc)})

@app.middleware('http')
async def local_origin(request: Request, call_next):
    # Local-only app: prevent cross-origin sites from submitting localhost jobs.
    origin = request.headers.get('origin')
    if origin and origin != str(request.base_url).rstrip('/'):
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=403, content={'detail': 'Cross-origin requests are not allowed.'})
    return await call_next(request)

@app.get('/api/health')
def health(): return {'status': 'ok'}
@app.get('/api/frontend-config')
def frontend_config(request: Request):
    return {
        'frontend_language': request.app.state.language_config.frontend_language,
        'developer_mode': request.app.state.developer_mode,
    }

def require_developer_mode(request: Request):
    if not request.app.state.developer_mode:
        raise HTTPException(status_code=403, detail='Developer mode is disabled.')

DEVELOPER_SAMPLE_PREFIX = 'developer-sample-'

def developer_sample_definitions():
    with Path(__file__).with_name('developer_sample_characters.json').open(encoding='utf-8') as source:
        samples = json.load(source)
    if (not isinstance(samples, list) or len(samples) != 10
            or any(not isinstance(item, dict) or not isinstance(item.get('id'), str)
                   or not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', item['id']) for item in samples)
            or len({item['id'] for item in samples}) != len(samples)):
        raise HTTPException(500, 'The developer sample character catalog must contain exactly 10 entries.')
    return samples

def developer_sample_ids(samples):
    return [DEVELOPER_SAMPLE_PREFIX + item['id'] for item in samples]

def developer_sample_asset_path(name):
    if not isinstance(name, str) or Path(name).name != name:
        raise HTTPException(500, 'A developer sample character references an invalid asset path.')
    asset_dir = DATA / 'assets'
    path = asset_dir / name
    if path.resolve().parent != asset_dir.resolve():
        raise HTTPException(500, 'A developer sample character references an invalid asset path.')
    return path

def developer_sample_state(projects):
    ordered = sorted(projects, key=lambda row: row.id)
    version = hashlib.sha256(json.dumps([(row.id, row.created.isoformat()) for row in ordered]).encode()).hexdigest()
    return {'project_ids': [row.id for row in ordered], 'version': version}

@app.get('/api/developer/sample-characters')
def developer_sample_status(request: Request):
    require_developer_mode(request)
    ids = set(developer_sample_ids(developer_sample_definitions()))
    with Session() as s:
        projects = [row for row in s.query(Record).filter(Record.id.in_(ids)).all() if row.kind == 'project']
        state = developer_sample_state(projects)
    return {'seeded': bool(projects), 'count': len(projects), 'total': len(ids), **state}

@app.post('/api/developer/sample-characters/toggle')
def toggle_developer_samples(request: Request, body: DeveloperSamplesToggleIn):
    require_developer_mode(request)
    samples = developer_sample_definitions()
    ids = developer_sample_ids(samples)
    files = set()
    removed_count = 0
    seeded = False
    with Session.begin() as s:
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
                retained_paths.update(ref.get('path') for ref in run.body.get('snapshot', {}).get('references', []))
                retained_paths.add(run.body.get('preview'))
            for row in children:
                if row.kind == 'asset' and row.body.get('path'):
                    if row.body['path'] not in retained_paths:
                        files.add(developer_sample_asset_path(row.body['path']))
                elif row.kind == 'run' and row.body.get('preview'):
                    if row.body['preview'] not in retained_paths:
                        files.add(developer_sample_asset_path(row.body['preview']))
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
                                 body=ProjectIn(name=sample['name'], instructions=sample['instructions']).model_dump())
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

@app.get('/api/presets')
def presets(): return {item['id'][8:]: item['revisions'][-1]['preset']['prompt'] for item in builtin_presets.items()}

def primitive_preset_detail(row):
    revisions = deepcopy(row.body['revisions'])
    return {'id': row.id, 'builtin': False, 'archived': bool(row.body.get('archived_at')), 'purged': bool(row.body.get('purged_at')),
            'edit_version': library.version(row.body),
            'revision': revisions[-1]['revision'], 'preset': deepcopy(revisions[-1]['preset']),
            'revisions': revisions}

@app.get('/api/primitive-presets')
def primitive_presets(request: Request, include_archived: bool = False):
    catalog, catalog_hash = builtin_presets.read()
    developer = request.app.state.developer_mode
    builtins = []
    for item in catalog['presets']:
        if item.get('archived') and not include_archived: continue
        history = deepcopy(item['revisions'])
        builtins.append({'id': item['id'], 'builtin': True, 'archived': bool(item.get('archived')),
                         'revision': history[-1]['revision'], 'preset': history[-1]['preset'],
                         'revisions': history if developer else [history[-1]],
                         'catalog_hash': catalog_hash if developer else None,
                         'catalog_writable': builtin_presets.available() if developer else False})
    with Session() as s:
        custom = [primitive_preset_detail(row) for row in records(s, 'primitive_preset')
                  if (include_archived or not row.body.get('archived_at')) and (include_archived or not row.body.get('purged_at'))]
        return builtins + custom

@app.post('/api/primitive-presets', status_code=201)
def create_primitive_preset(body: PrimitivePresetIn):
    preset = body.model_dump(exclude_unset=True)
    with Session.begin() as s:
        row = Record(kind='primitive_preset', body={'revisions': [{'revision': 1, 'preset': preset}]})
        s.add(row); s.flush()
        return primitive_preset_detail(row)

@app.put('/api/primitive-presets/{id}')
def revise_primitive_preset(id: str, body: PrimitivePresetRevisionIn, request: Request):
    if id.startswith('builtin:'):
        require_developer_mode(request)
        with builtin_presets.edit(body.catalog_hash, body.confirmed) as catalog:
            item = next((entry for entry in catalog['presets'] if entry['id'] == id), None)
            if item is None: raise HTTPException(404, 'Built-in preset not found.')
            if item.get('archived'): raise HTTPException(409, 'Restore the preset before editing it.')
            history = item['revisions']
            if history[-1]['revision'] != body.base_revision: raise HTTPException(409, 'Preset changed. Reload before saving; your draft has been kept.')
            preset = body.model_dump(exclude_unset=True, exclude={'base_revision', 'reset_proposals', 'catalog_hash', 'confirmed'})
            resets = [proposal.model_dump(exclude_unset=True) for proposal in body.reset_proposals]
            if preset == history[-1]['preset'] and not resets: raise ValueError('The preset has not changed.')
            history.append({'revision': history[-1]['revision'] + 1, 'preset': preset, 'reset_proposals': resets})
        return {'id': id, 'revision': history[-1]['revision']}
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        row = get(s, id, 'primitive_preset')
        if row.body.get('archived_at'): raise HTTPException(409, 'Restore the preset before editing it.')
        history = deepcopy(row.body['revisions'])
        if history[-1]['revision'] != body.base_revision:
            raise HTTPException(409, 'Preset changed. Reload before saving; your draft has been kept.')
        preset = body.model_dump(exclude_unset=True, exclude={'base_revision', 'reset_proposals', 'catalog_hash', 'confirmed'})
        resets = [proposal.model_dump(exclude_unset=True) for proposal in body.reset_proposals]
        if preset == history[-1]['preset'] and not resets: raise ValueError('The preset has not changed.')
        history.append({'revision': history[-1]['revision'] + 1, 'preset': preset, 'reset_proposals': resets})
        row.body = {**row.body, 'revisions': history}
        return primitive_preset_detail(row)

def update_builtin_archive(id, request, body, archived):
    require_developer_mode(request)
    if body is None: raise HTTPException(400, 'Confirm the built-in preset change before writing the catalog.')
    with builtin_presets.edit(body.catalog_hash, body.confirmed) as catalog:
        item = next((entry for entry in catalog['presets'] if entry['id'] == id), None)
        if item is None: raise HTTPException(404, 'Built-in preset not found.')
        item['archived'] = archived
    return {'id': id, 'archived': archived}

@app.post('/api/primitive-presets/{id}/archive')
def archive_primitive_preset(id: str, request: Request, body: PresetArchiveIn | None = None):
    if id.startswith('builtin:'): return update_builtin_archive(id, request, body, True)
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        row = get(s, id, 'primitive_preset')
        if body and body.base_version is not None and body.base_version != library.version(row.body): raise HTTPException(409, 'Preset changed. Reload before changing its archive state.')
        if row.body.get('purged_at'): raise HTTPException(409, 'This preset was permanently cleaned up.')
        if not row.body.get('archived_at'):
            row.body = {**row.body, 'archived_at': datetime.now(timezone.utc).isoformat()}
        return primitive_preset_detail(row)

@app.post('/api/primitive-presets/{id}/restore')
def restore_primitive_preset(id: str, request: Request, body: PresetArchiveIn | None = None):
    if id.startswith('builtin:'): return update_builtin_archive(id, request, body, False)
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        row = get(s, id, 'primitive_preset')
        if body and body.base_version is not None and body.base_version != library.version(row.body): raise HTTPException(409, 'Preset changed. Reload before changing its archive state.')
        if row.body.get('purged_at'): raise HTTPException(409, 'This preset was permanently cleaned up.')
        row.body = {key: value for key, value in row.body.items() if key != 'archived_at'}
        return primitive_preset_detail(row)

@app.post('/api/primitive-presets/{id}/promote', status_code=201)
def promote_primitive_preset(id: str, body: BuiltinPresetMutationIn, request: Request):
    require_developer_mode(request)
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        row = get(s, id, 'primitive_preset')
        if row.body.get('archived_at'): raise HTTPException(409, 'Restore the preset before promotion.')
        if body.source_revision != row.body['revisions'][-1]['revision']: raise HTTPException(409, 'The custom preset changed. Review it again before promotion.')
        preset = deepcopy(row.body['revisions'][-1]['preset'])
        builtin_id = 'builtin:' + uuid4().hex
        with builtin_presets.edit(body.catalog_hash, body.confirmed) as catalog:
            catalog['presets'].append({'id': builtin_id, 'archived': False, 'revisions': [{'revision': 1, 'preset': preset}]})
    return {'id': builtin_id, 'revision': 1}

def contains_preset_reference(value, preset_id):
    if isinstance(value, dict):
        source = value.get('preset_source')
        return (isinstance(source, dict) and source.get('preset_id') == preset_id) or any(contains_preset_reference(item, preset_id) for item in value.values())
    if isinstance(value, list): return any(contains_preset_reference(item, preset_id) for item in value)
    return False

@app.post('/api/primitive-presets/{id}/cleanup')
def cleanup_primitive_preset(id: str, body: PresetCleanupIn):
    if id.startswith('builtin:'): raise HTTPException(403, 'Built-in presets cannot be permanently removed.')
    if not body.confirmed: raise HTTPException(400, 'Confirm permanent cleanup first.')
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        row = get(s, id, 'primitive_preset')
        if library.version(row.body) != body.base_version: raise HTTPException(409, 'Preset changed. Reload before cleaning it up.')
        if not row.body.get('archived_at'): raise HTTPException(409, 'Only archived custom presets can be cleaned up.')
        referenced = any(other.id != row.id and contains_preset_reference(other.body, id) for other in s.query(Record).all())
        if referenced and row.body.get('purged_at'): raise HTTPException(409, 'Preset history is still referenced and cannot be removed.')
        if referenced: row.body = {**row.body, 'purged_at': datetime.now(timezone.utc).isoformat()}
        else: s.delete(row)
        return {'ok': True, 'history_retained': referenced}

def validate_preset_source(s, source, *, allow_archived=False):
    if not source: return
    preset_id, revision = source['preset_id'], source['revision']
    if preset_id.startswith('builtin:'):
        item = builtin_presets.find(preset_id)
        if item.get('archived') and not allow_archived: raise ValueError('Restore the archived preset before creating cards from it.')
        if not any(version['revision'] == revision for version in item['revisions']): raise ValueError('Preset version not found.')
        return
    row = get(s, preset_id, 'primitive_preset')
    if row.body.get('archived_at') and not allow_archived:
        raise ValueError('Restore the archived preset before creating cards from it.')
    if not any(item['revision'] == revision for item in row.body['revisions']):
        raise ValueError('Preset version not found.')

def retain_preset_source(data, original, trusted=None):
    source = original.get('preset_source')
    requested = data.get('preset_source')
    if requested is not None and requested != source:
        verified = trusted.get('preset_source') if trusted else None
        if not source or requested.get('preset_id') != source.get('preset_id') or requested != verified:
            raise ValueError('An existing card cannot change its preset source without a verified revision.')
        source = verified
    data['preset_source'] = deepcopy(source)
@app.get('/api/settings')
def read_settings():
    with Session() as s: return settings(s)
@app.put('/api/settings')
def save_settings(body: SettingsIn):
    from urllib.parse import urlparse
    u = urlparse(body.comfyui_url)
    if u.scheme not in ['http', 'https'] or not u.hostname or u.username or u.password: raise ValueError('Enter a valid ComfyUI HTTP URL without credentials.')
    with Session.begin() as s:
        if body.openai_model and is_hidden_model(s, 'openai', body.openai_model):
            raise ValueError('Activate this model in Manage models before selecting it as the studio default.')
        row = s.get(Record, 'settings')
        if row: row.body = body.model_dump()
        else: s.add(Record(id='settings', kind='settings', body=body.model_dump()))
    return body
@app.get('/api/providers')
def provider_info():
    catalog = get_catalog()
    openai_catalog = catalog['providers']['openai']
    comfyui_catalog = catalog['providers']['comfyui']
    with Session() as s:
        default_model = effective_openai_default(s)
        model = settings(s)['openai_model'] or default_model
        openai_models = [entry | {'catalogued': True} for entry in managed_models(s, 'openai')]
        workflows = records(s, 'workflow')
        workflow_models = []
        for workflow in workflows:
            mappings = workflow.body['mappings']
            reference_roles = sorted(role for role in mappings if role in ['source', 'character1', 'character2', 'character3', 'style'])
            workflow_models.append({
                'id': workflow.id,
                'label': workflow.body['name'],
                'catalogued': True,
                'capabilities': {
                    'text_to_image': 'prompt' in mappings,
                    'image_editing': bool(reference_roles),
                    'reference_roles': reference_roles,
                    'output_nodes': workflow.body['outputs'],
                },
                'parameters': {key[6:]: {'target': target} for key, target in mappings.items() if key.startswith('param:')},
            })
    for model_id in {model, default_model}:
        if model_id and not any(entry['id'] == model_id for entry in openai_models):
            openai_models.append({
                'id': model_id,
                'label': model_id,
                'catalogued': False,
                'capabilities': {},
                'parameters': deepcopy(parameter_definitions('openai', model_id)),
            })
    return [
        {
            'id': 'openai',
            'name': openai_catalog.get('name', 'OpenAI Images'),
            'configured': bool(os.getenv('OPENAI_API_KEY')),
            'model': model,
            'default_model': default_model,
            'models': openai_models,
            'custom_model_parameters': deepcopy(openai_catalog.get('custom_model_parameters', {})),
            'source_url': openai_catalog.get('source_url'),
        },
        {
            'id': 'comfyui',
            'name': comfyui_catalog.get('name', 'ComfyUI / Flux'),
            'configured': True,
            'model': 'Imported workflow',
            'workflows': workflow_models,
        },
    ]

@app.put('/api/model-preferences')
def save_model_preferences(body: ModelPreferencesIn):
    catalog = get_catalog()['providers']
    entries = [item.model_dump() for item in body.models]
    keys = [(item['provider'], item['model_id']) for item in entries]
    if len(set(keys)) != len(keys):
        raise ValueError('Model preferences must not contain duplicate models.')
    catalog_keys = {('openai', model['id']) for model in catalog['openai']['models']}
    if any(key not in catalog_keys for key in keys):
        raise ValueError('Model preferences contain an unknown catalog model.')
    if set(keys) != catalog_keys:
        raise ValueError('Model preferences must include every catalog model. Reload and try again.')
    if not any(item['provider'] == 'openai' and item['active'] for item in entries):
        raise ValueError('At least one OpenAI model must be active.')
    with Session.begin() as s:
        previous = model_preferences(s)
        retained = [item for item in previous if (item['provider'], item['model_id']) not in catalog_keys]
        row = s.get(Record, 'model_preferences')
        data = {'models': entries + retained}
        if row:
            row.body = data
        else:
            s.add(Record(id='model_preferences', kind='model_preferences', body=data))
    return {'saved': True}
def folder_scope(s, scope):
    if scope == 'characters': return 'character_folder', None
    get(s, scope, 'project')
    return 'gallery_folder', scope

def scoped_folders(s, kind, project_id):
    return [row for row in records(s, kind) if row.project_id == project_id]

def folder_by_id(s, kind, project_id, folder_id):
    folder = s.get(Record, folder_id)
    if not folder or folder.kind != kind or folder.project_id != project_id:
        raise HTTPException(404, 'Folder not found.')
    return folder

def folder_name_available(s, kind, project_id, name, except_id=None):
    if any(row.id != except_id and row.body['name'].casefold() == name.casefold() for row in scoped_folders(s, kind, project_id)):
        raise ValueError('A folder with this name already exists.')

@app.get('/api/folders/{scope}')
def list_folders(scope: str):
    with Session() as s:
        kind, project_id = folder_scope(s, scope)
        return [serialize(row) for row in scoped_folders(s, kind, project_id)]

@app.post('/api/folders/{scope}', status_code=201)
def create_folder(scope: str, body: FolderNameIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        kind, project_id = folder_scope(s, scope)
        folder_name_available(s, kind, project_id, body.name)
        row = Record(kind=kind, project_id=project_id, body={'name': body.name, 'item_ids': []})
        s.add(row); s.flush()
        return serialize(row)

@app.patch('/api/folders/{scope}/{folder_id}')
def rename_folder(scope: str, folder_id: str, body: FolderNameIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        kind, project_id = folder_scope(s, scope)
        row = folder_by_id(s, kind, project_id, folder_id)
        folder_name_available(s, kind, project_id, body.name, row.id)
        row.body = {**row.body, 'name': body.name}
        return serialize(row)

@app.put('/api/folders/{scope}/items/{item_id}')
def set_folder_memberships(scope: str, item_id: str, body: FolderMembershipIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        kind, project_id = folder_scope(s, scope)
        item = get(s, item_id, 'project' if kind == 'character_folder' else 'asset')
        if kind == 'gallery_folder':
            local_gallery_item = item.project_id == project_id and item.body.get('role') in ('source', 'output', 'finished')
            linked_reference = False
            project = get(s, project_id, 'project')
            if item.project_id != project_id and linked_persistence._state(project) is not None:
                try:
                    linked_reference = item_id in linked_persistence.read(s, project_id).resolved.references
                except linked_persistence.LinkedConflict as exc:
                    raise HTTPException(409, str(exc)) from exc
            if not local_gallery_item and not linked_reference:
                raise ValueError('Choose an image from this character’s gallery.')
        folders = scoped_folders(s, kind, project_id)
        selected = set(body.folder_ids)
        current = {folder.id for folder in folders if item_id in folder.body.get('item_ids', [])}
        if body.expected_folder_ids is not None and set(body.expected_folder_ids) != current:
            raise HTTPException(409, 'Folder memberships changed. Close and reopen the editor, then try again.')
        if not selected.issubset({folder.id for folder in folders}):
            raise ValueError('Choose folders from the same library.')
        for folder in folders:
            ids = [member_id for member_id in folder.body.get('item_ids', []) if member_id != item_id]
            if folder.id in selected: ids.append(item_id)
            folder.body = {**folder.body, 'item_ids': ids}
    return {'ok': True}

@app.delete('/api/folders/{scope}/{folder_id}')
def delete_folder(scope: str, folder_id: str):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        kind, project_id = folder_scope(s, scope)
        s.delete(folder_by_id(s, kind, project_id, folder_id))
    return {'ok': True}

def linked_dependents(s, project_id, item_id=None, kind=None):
    try:
        affected = []
        for child_id in linked_persistence.descendants(s, project_id):
            child = s.get(Record, child_id)
            if item_id is not None and not child.body.get('trashed_at'):
                # Even a hidden item can be named by a mask in the chain. Its
                # removal would make that persisted intent impossible to resolve.
                linked_persistence.read(s, child_id)
            item = {'id': child.id, 'name': child.body['name']}
            if child.body.get('trashed_at'):
                item['trashed'] = True
            affected.append(item)
        return affected
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

def require_no_linked_dependents(s, project_id, item_id=None, kind=None):
    affected = linked_dependents(s, project_id, item_id, kind)
    if affected:
        names = ', '.join(item['name'] for item in affected)
        raise HTTPException(409, f'Linked characters depend on this item: {names}. Detach them first.')

def require_unlinked_card_operation(s, project_id):
    project = get(s, project_id, 'project')
    if linked_persistence._state(project) is not None:
        raise HTTPException(409, 'Use the linked card endpoints for this character.')

def validate_linked_descendants(s, project_id):
    try:
        s.flush()
        project = get(s, project_id, 'project')
        if linked_persistence._state(project) is not None:
            linked_persistence.read(s, project_id)
        for child_id in linked_persistence.descendants(s, project_id):
            linked_persistence.read(s, child_id)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, f'This change would invalidate a linked character: {exc}') from exc

def delete_gallery_assets(s, project_id, items, additional_deleting=()):
    deleting = {item.id for item in items} | set(additional_deleting)
    runs = records(s, 'run', project_id)
    all_assets = records(s, 'asset')
    all_runs = records(s, 'run')
    for item in items:
        if item.project_id != project_id or item.body.get('role') not in ('source', 'output', 'finished'):
            raise HTTPException(409, 'An image is no longer available in this gallery. Review your choices again.')
        if item.body.get('role') == 'source':
            if linked_persistence._state(get(s, project_id, 'project')) is not None:
                raise HTTPException(409, 'Use the linked reference endpoint for this character.')
            require_no_linked_dependents(s, project_id, item.id, 'reference')
        path = item.body['path']
        if any(any(ref.get('id') == item.id or ref.get('path') == path for ref in run.body.get('snapshot', {}).get('references', [])) for run in all_runs):
            raise ValueError('This image is used by a saved generation and cannot be deleted.')
        if any(run.body.get('selected') == item.id and any(child.body.get('parent_run_id') == run.id and (child.body.get('status') in ACTIVE or child.body.get('worker_in_flight')) for child in runs) for run in runs):
            raise ValueError('This image is needed by a pending dependent generation.')
        if any(other.id not in deleting and other.body.get('role') != 'deleted' and other.body.get('path') == path for other in all_assets):
            raise ValueError('This image file is used by another asset and cannot be deleted.')
    for item in items:
        for run in runs:
            if item.id not in run.body.get('outputs', []): continue
            remaining = [output for output in run.body['outputs'] if output != item.id]
            run.body = {**run.body, 'outputs': remaining,
                        'preview': run.body.get('preview') if remaining else None,
                        'selected': None if run.body.get('selected') == item.id else run.body.get('selected')}
        item.body = {**item.body, 'role': 'deleted', 'folder_cleanup_pending': True}
        for preview in records(s, 'card_preview', project_id):
            if preview.body.get('asset_id') == item.id: s.delete(preview)
    if items:
        mark_project_edited(s, project_id)

@app.post('/api/folders/{scope}/{folder_id}/delete')
def delete_folder_contents(scope: str, folder_id: str, body: FolderDeleteIn):
    cleanup_needed = False
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        kind, project_id = folder_scope(s, scope)
        folder = folder_by_id(s, kind, project_id, folder_id)
        folders = scoped_folders(s, kind, project_id)
        members = set(folder.body.get('item_ids', []))
        shared = members & {item_id for other in folders if other.id != folder.id for item_id in other.body.get('item_ids', [])}
        deleting, retaining = set(body.delete_item_ids), set(body.retain_item_ids)
        if (set(body.expected_members) != members or set(body.expected_shared) != shared
                or deleting & retaining or deleting | retaining != members):
            raise HTTPException(409, 'The folder contents changed. Review your choices again.')
        items = [get(s, item_id, 'project' if kind == 'character_folder' else 'asset') for item_id in deleting]
        if kind == 'character_folder':
            for item in items:
                require_no_linked_dependents(s, item.id)
                if any(run.body.get('status') in ACTIVE or run.body.get('worker_in_flight') for run in records(s, 'run', item.id)):
                    raise HTTPException(409, 'Cancel or finish active runs before moving this project to trash.')
            for item in items:
                item.body = {**item.body, 'trashed_at': datetime.now(timezone.utc).isoformat()}
        else:
            delete_gallery_assets(s, project_id, items)
            cleanup_needed = bool(items)
        for other in folders:
            if other.id != folder.id and deleting:
                other.body = {**other.body, 'item_ids': [item_id for item_id in other.body.get('item_ids', []) if item_id not in deleting]}
        s.delete(folder)
    if cleanup_needed:
        try:
            cleanup_deleted_folder_assets()
        except Exception:
            logging.getLogger(__name__).exception('Could not clean up deleted folder images')
    return {'ok': True}

def cleanup_deleted_folder_assets():
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        assets = records(s, 'asset')
        pending = [asset for asset in assets if asset.body.get('role') == 'deleted' and asset.body.get('folder_cleanup_pending')]
        if not pending: return
        runs = records(s, 'run')
        for asset in pending:
            path = asset.body['path']
            if any(other.id != asset.id and other.body.get('role') != 'deleted' and other.body.get('path') == path for other in assets):
                continue
            if any(any(ref.get('id') == asset.id or ref.get('path') == path for ref in run.body.get('snapshot', {}).get('references', [])) for run in runs):
                continue
            try:
                asset_dir = DATA / 'assets'
                file_path = asset_dir / path
                if file_path.resolve().parent != asset_dir.resolve():
                    logging.getLogger(__name__).warning('Invalid deleted image path %s', path)
                    continue
                file_path.unlink(missing_ok=True)
            except OSError:
                logging.getLogger(__name__).exception('Could not remove deleted image file %s', path)
                continue
            asset.body = {key: value for key, value in asset.body.items() if key != 'folder_cleanup_pending'}

@app.get('/api/projects')
def projects():
    with Session() as s:
        sources = {row.id: row for row in records(s, 'saved_card')}
        cards = records(s, 'card')
        assets = records(s, 'asset')
        all_projects = records(s, 'project')
        linked_children = {}
        for item in all_projects:
            variant = item.body.get('variant')
            if isinstance(variant, dict) and variant.get('mode') == 'linked':
                parent = variant.get('parent_id')
                linked_children[parent] = linked_children.get(parent, 0) + 1
        result = []
        for p in all_projects:
            if p.body.get('trashed_at'): continue
            data = {**serialize(p), 'cover_asset_id': character_cover(p, [a for a in assets if a.project_id == p.id]),
                    'saved_card_changes': library.changed_count([c.body for c in cards if c.project_id == p.id], sources)}
            if linked_children.get(p.id): data['linked_children'] = linked_children[p.id]
            variant = p.body.get('variant')
            if isinstance(variant, dict) and variant.get('mode') == 'linked':
                has_overrides = bool(variant.get('fields') or variant.get('cards', {}).get('overrides') or
                                     variant.get('references', {}).get('overrides') or
                                     variant.get('cards', {}).get('hidden') or variant.get('references', {}).get('hidden'))
                data['variant'] = {**variant, 'has_overrides': has_overrides}
            result.append(data)
        return result

COVER_ASSET_ROLES = ('source', 'character', 'style', 'frame', 'output', 'finished')

def cover_asset_available(asset):
    return asset.body.get('role') in COVER_ASSET_ROLES and (DATA / 'assets' / asset.body.get('path', '')).is_file()

def available_cover_assets(assets):
    return [a for a in assets if cover_asset_available(a)]

def character_cover(project, assets):
    selected_id = project.body.get('cover_asset_id')
    if selected_id:
        selected = next((a for a in assets if a.id == selected_id), None)
        if selected and cover_asset_available(selected):
            return selected.id
    for asset in sorted((a for a in assets if a.body.get('role') == 'character'), key=lambda a: (a.created, a.id)):
        if cover_asset_available(asset):
            return asset.id
    for asset in sorted((a for a in assets if a.body.get('role') == 'output'), key=lambda a: (a.created, a.id), reverse=True):
        if cover_asset_available(asset):
            return asset.id
    return None
@app.get('/api/projects/trash')
def trashed_projects():
    with Session() as s: return [serialize(p) for p in records(s, 'project') if p.body.get('trashed_at')]
@app.post('/api/projects', status_code=201)
def create_project(body: ProjectIn):
    with Session.begin() as s:
        r = Record(kind='project', body=body.model_dump()); s.add(r); s.flush(); mark_project_edited(s, r.id); return serialize(r)
def cleanup_incomplete_project_copies():
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        referenced = {asset.body.get('path') for asset in records(s, 'asset')}
        for run in records(s, 'run'):
            referenced.update(ref.get('path') for ref in run.body.get('snapshot', {}).get('references', []))
            referenced.add(run.body.get('preview'))
        for path in (DATA / 'assets').iterdir():
            if (path.is_file() or path.is_symlink()) and re.fullmatch(r'project-copy-[0-9a-f]{32}(?:\.[a-zA-Z0-9]+)?', path.name) and path.name not in referenced:
                path.unlink(missing_ok=True)
@app.put('/api/projects/{id}')
def edit_project(id: str, body: ProjectIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r = get(s,id,'project')
        if linked_persistence._state(r) is not None:
            raise HTTPException(409, 'Use linked field controls to edit this character.')
        if any(r.body.get(k) != v for k, v in body.model_dump().items()):
            r.body = {**r.body, **body.model_dump()}
            mark_project_edited(s, id)
        return serialize(r)
@app.patch('/api/projects/{id}/name')
def rename_project(id: str, body: ProjectNameIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r = get(s, id, 'project')
        if r.body['name'] != body.name:
            r.body = {**r.body, 'name': body.name}
            mark_project_edited(s, id)
        return serialize(r)
@app.patch('/api/projects/{id}/instructions')
def edit_project_instructions(id: str, body: ProjectInstructionsIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        if linked_persistence._state(project) is not None:
            raise HTTPException(409, 'Use linked field controls to edit this character.')
        if project.body.get('instructions') != body.instructions:
            project.body = {**project.body, 'instructions': body.instructions}
            mark_project_edited(s, id)
        return serialize(project)
@app.post('/api/projects/{id}/duplicate', status_code=201)
def duplicate_project(id: str, body: DuplicateProjectIn):
    copied = []
    try:
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            source = get(s, id, 'project')
            resolved = None
            if source.body.get('variant', {}).get('mode') == 'linked':
                try:
                    resolved = linked_persistence.read(s, id).resolved
                except linked_persistence.LinkedConflict as exc:
                    raise HTTPException(409, str(exc)) from exc
            project_body = deepcopy(source.body)
            if resolved is not None:
                project_body['instructions'] = resolved.fields['instructions']
            project_body.pop('trashed_at', None)
            project_body.pop('last_edited_at', None)
            project_body.pop('last_opened_at', None)
            project_body.pop('cover_asset_id', None)
            project_body.pop('variant', None)
            project_body['name'] = body.name
            project = Record(id=uuid4().hex, kind='project', body=project_body)
            s.add(project)
            if resolved is None:
                cards = records(s, 'card', id)
            else:
                from types import SimpleNamespace
                cards = [SimpleNamespace(id=key, body=value, created=s.get(Record, key).created)
                         for key, value in resolved.cards.items()]
            validate_graph([serialize(card) for card in cards])
            ids = {card.id: uuid4().hex for card in cards}
            for card in cards:
                data = deepcopy(card.body)
                if data.get('parent_id'): data['parent_id'] = ids[data['parent_id']]
                s.add(Record(id=ids[card.id], kind='card', project_id=project.id, body=data))
            if body.include_references:
                assets = (records(s, 'asset', id) if resolved is None else
                          [s.get(Record, key) for key in resolved.references])
                for asset in assets:
                    if asset.body.get('role') not in ('source', 'character', 'style', 'frame'): continue
                    aid = uuid4().hex
                    path = 'project-copy-' + aid + Path(asset.body['path']).suffix
                    destination = DATA / 'assets' / path
                    try:
                        src = (DATA / 'assets' / asset.body['path']).open('rb')
                    except FileNotFoundError:
                        raise HTTPException(400, 'A reference or frame file is missing. Restore or detach it before duplicating.')
                    with src, destination.open('xb') as dst:
                        copied.append(destination)
                        shutil.copyfileobj(src, dst)
                    data = {**deepcopy(asset.body), 'path': path}
                    s.add(Record(id=aid, kind='asset', project_id=project.id, body=data))
            s.flush()
            mark_project_edited(s, project.id)
            result = serialize(project)
        return result
    except Exception:
        for path in copied: path.unlink(missing_ok=True)
        raise

@app.post('/api/projects/{id}/independent-variants', status_code=201)
def create_independent_variant(id: str, body: IndependentVariantIn):
    return character_variants.create_independent_variant(id, body, session_factory=Session, data_dir=DATA)

@app.post('/api/projects/{id}/linked-variants', status_code=201)
def create_linked_variant(id: str, body: ProjectNameIn):
    try:
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            get(s, id, 'project')
            child = linked_persistence.create(s, id, body.name)
            mark_project_edited(s, child.id)
            return serialize(child)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

@app.post('/api/projects/{id}/linked-fields/{field}')
def edit_linked_field(id: str, field: Literal['instructions'], body: LinkedFieldOperationIn):
    try:
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            get(s, id, 'project')
            view = linked_persistence.update_field(s, id, body.expected_version, field, body.action, body.value)
            mark_project_edited(s, id)
            return {'version': view.version, 'value': view.resolved.fields[field],
                    'provenance': view.resolved.provenance['fields'][field]}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

@app.post('/api/projects/{id}/linked-overrides/clear')
def clear_linked_overrides(id: str, body: LinkedClearIn):
    if not body.confirmed:
        raise HTTPException(400, 'Confirm clearing overrides first.')
    try:
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            get(s, id, 'project')
            view = linked_persistence.clear_overrides(s, id, body.expected_version, confirmed=True)
            mark_project_edited(s, id)
            return {'version': view.version}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

@app.post('/api/projects/{id}/linked-cards/{card_id}/fields/{field}')
def edit_linked_card_field(id: str, card_id: str, field: str, body: LinkedFieldOperationIn):
    try:
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            get(s, id, 'project')
            view = linked_persistence.update_card_field(s, id, body.expected_version, card_id,
                                                        field, body.action, body.value)
            mark_project_edited(s, id)
            return {'version': view.version}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

@app.post('/api/projects/{id}/linked-cards/{card_id}/detach')
def detach_linked_card(id: str, card_id: str, body: LinkedDetachIn):
    try:
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            get(s, id, 'project')
            view = linked_lifecycle.detach_card(s, id, card_id, body.expected_version)
            return {'version': view.version, 'card_id': card_id}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

@app.get('/api/projects/{id}/linked-dependents')
def project_linked_dependents(id: str):
    with Session() as s:
        s.connection().exec_driver_sql('BEGIN')
        get(s, id, 'project')
        return {'dependents': linked_dependents(s, id)}

@app.get('/api/projects/{id}/linked-state')
def project_linked_state(id: str):
    with Session() as s:
        s.connection().exec_driver_sql('BEGIN')
        project = get(s, id, 'project')
        if project.body.get('variant', {}).get('mode') != 'linked':
            raise HTTPException(409, 'Character is not linked.')
        try:
            view = linked_persistence.read(s, id)
            projected, card_ids = linked_persistence.project_cards(s, id, view)
            return {'version': view.version, 'dependents': linked_dependents(s, id),
                    'cards': [{'id': key, **body} for key, body in projected.resolved.cards.items()],
                    'card_ids': card_ids, 'fields': view.resolved.fields,
                    'references': [{'id': key, **body} for key, body in view.resolved.references.items()],
                    'provenance': view.resolved.provenance,
                    'hidden': {'cards': project.body['variant']['cards']['hidden'],
                               'references': project.body['variant']['references']['hidden']}}
        except linked_persistence.LinkedConflict as exc:
            raise HTTPException(409, str(exc)) from exc

@app.get('/api/cards/{id}/linked-dependents')
def card_linked_dependents(id: str):
    with Session() as s:
        s.connection().exec_driver_sql('BEGIN')
        card = get(s, id, 'card')
        return {'dependents': linked_dependents(s, card.project_id, id, 'card')}

@app.get('/api/cards/{id}/preservation')
def card_preservation_preview(id: str):
    with Session() as s:
        s.connection().exec_driver_sql('BEGIN')
        card = get(s, id, 'card')
        try:
            ids = [card.project_id, *linked_persistence.descendants(s, card.project_id)]
            views = {project_id: linked_persistence.read(s, project_id) for project_id in ids}
            versions = {project_id: views[project_id].version for project_id in ids}
            direct = [project_id for project_id in ids[1:]
                      if linked_persistence._state(get(s, project_id, 'project'))['parent_id'] == card.project_id]
            branches = []
            for child in direct:
                owners = [child, *linked_persistence.descendants(s, child)]
                branches.append({'id': child, 'name': get(s, child, 'project').body['name'],
                                 'visible': id in views[child].resolved.cards,
                                 'blockers': linked_lifecycle.card_branch_removal_blockers(s, id, owners, views)})
            return {'dependents': linked_dependents(s, card.project_id, id, 'card'), 'versions': versions,
                    'branches': branches}
        except linked_persistence.LinkedConflict as exc:
            raise HTTPException(409, str(exc)) from exc

@app.post('/api/cards/{id}/preserve-and-remove')
def preserve_and_remove_card(id: str, body: PreserveReferenceChoiceIn):
    if not body.confirmed:
        raise HTTPException(400, 'Confirm preserving and removing this card first.')
    try:
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            get(s, id, 'card')
            return linked_lifecycle.preserve_and_remove_card(s, id, body.expected_versions, choices=body.choices)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

@app.get('/api/assets/{id}/linked-dependents')
def reference_linked_dependents(id: str):
    with Session() as s:
        s.connection().exec_driver_sql('BEGIN')
        asset = get(s, id, 'asset')
        return {'dependents': linked_dependents(s, asset.project_id, id, 'reference')}

@app.get('/api/assets/{id}/reference/preservation')
def reference_preservation_preview(id: str):
    with Session() as s:
        s.connection().exec_driver_sql('BEGIN')
        asset = get(s, id, 'asset')
        if asset.body.get('role') not in linked_persistence.REFERENCE_ROLES:
            raise HTTPException(409, 'The active reference is no longer available.')
        try:
            ids = [asset.project_id, *linked_persistence.descendants(s, asset.project_id)]
            versions = {project_id: linked_persistence.read(s, project_id).version for project_id in ids}
            direct = [project_id for project_id in ids[1:]
                      if linked_persistence._state(get(s, project_id, 'project'))['parent_id'] == asset.project_id]
            return {'dependents': linked_dependents(s, asset.project_id, id, 'reference'), 'versions': versions,
                    'branches': [{'id': project_id, 'name': get(s, project_id, 'project').body['name'],
                                  'visible': id in linked_persistence.read(s, project_id).resolved.references}
                                 for project_id in direct]}
        except linked_persistence.LinkedConflict as exc:
            raise HTTPException(409, str(exc)) from exc

@app.get('/api/projects/{id}/references/{asset_id}/preservation')
@app.get('/api/projects/{id}/references/{asset_id}/replacement')
def reference_replacement_preview(id: str, asset_id: str):
    with Session() as s:
        s.connection().exec_driver_sql('BEGIN')
        get(s, id, 'project')
        asset = get(s, asset_id, 'asset')
        if asset.body.get('role') not in linked_persistence.REFERENCE_ROLES:
            raise HTTPException(409, 'The active reference is no longer available.')
        try:
            owners = [id, *linked_persistence.descendants(s, id)]
            views = {owner: linked_persistence.read(s, owner) for owner in owners}
            if asset_id not in views[id].resolved.references:
                raise linked_persistence.LinkedConflict('The active reference is no longer available in this character.')
            direct = [owner for owner in owners[1:]
                      if linked_persistence._state(get(s, owner, 'project'))['parent_id'] == id]
            role = asset.body['role']
            limit = {'source': 1, 'style': 1, 'character': 3}.get(role)
            branches = []
            for child in direct:
                blockers = []
                for owner in [child, *linked_persistence.descendants(s, child)]:
                    others = sum(ref.get('role') == role for key, ref in views[owner].resolved.references.items() if key != asset_id)
                    if limit is not None and others >= limit:
                        blockers.append({'id': owner, 'name': get(s, owner, 'project').body['name']})
                branches.append({'id': child, 'name': get(s, child, 'project').body['name'],
                                 'visible': asset_id in views[child].resolved.references, 'replacement_blockers': blockers})
            return {'dependents': linked_dependents(s, id, asset_id, 'reference'),
                    'versions': {owner: view.version for owner, view in views.items()}, 'branches': branches}
        except linked_persistence.LinkedConflict as exc:
            raise HTTPException(409, str(exc)) from exc

@app.post('/api/projects/{id}/references/{asset_id}/preserve-and-remove')
def remove_project_reference(id: str, asset_id: str, body: PreserveReferenceChoiceIn):
    if not body.confirmed or body.choices is None:
        raise HTTPException(400, 'Confirm the reference removal and branch choices first.')
    try:
        return linked_lifecycle.preserve_and_remove_reference(
            asset_id, body.expected_versions, choices=body.choices, session_factory=Session,
            data_dir=DATA, target_project_id=id,
        )
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

@app.post('/api/projects/{id}/references/{asset_id}/replace', status_code=201)
async def replace_reference(id: str, asset_id: str, file: UploadFile = File(...), review: str = Form(...)):
    try:
        body = PreserveReferenceChoiceIn.model_validate_json(review)
    except ValidationError as exc:
        raise HTTPException(422, 'Invalid replacement review.') from exc
    if not body.confirmed or body.choices is None:
        raise HTTPException(400, 'Confirm the reference replacement and branch choices first.')
    data = await file.read(20 * 1024 * 1024 + 1)
    if len(data) > 20 * 1024 * 1024: raise ValueError('Image exceeds 20 MB')
    try:
        image = Image.open(io.BytesIO(data)); image.load(); image = ImageOps.exif_transpose(image).convert('RGBA')
    except Exception: raise ValueError('Upload a valid image.')
    if max(image.size) > 8192: raise ValueError('Image dimensions exceed 8192 pixels')
    try:
        return linked_lifecycle.preserve_and_remove_reference(
            asset_id, body.expected_versions, choices=body.choices, session_factory=Session, data_dir=DATA,
            target_project_id=id, replacement_image=image, replacement_name=file.filename,
        )
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

@app.post('/api/assets/{id}/reference/preserve-and-remove')
def preserve_and_remove_reference(id: str, body: PreserveReferenceChoiceIn):
    if not body.confirmed:
        raise HTTPException(400, 'Confirm preserving and removing this reference first.')
    try:
        return linked_lifecycle.preserve_and_remove_reference(id, body.expected_versions, choices=body.choices, session_factory=Session, data_dir=DATA)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

@app.post('/api/projects/{id}/detach-linked')
def detach_linked_project(id: str, body: LinkedDetachIn):
    try:
        return linked_lifecycle.detach(id, body.expected_version, session_factory=Session, data_dir=DATA)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

@app.post('/api/projects/{id}/linked-items/{kind}/visibility')
def set_linked_item_visibility(id: str, kind: Literal['cards', 'references'], body: LinkedItemVisibilityIn):
    try:
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            result = linked_persistence.set_item_hidden(s, id, body.expected_version, kind, body.origin_id, hidden=body.hidden)
            return {'version': result.version}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

@app.delete('/api/projects/{id}')
def trash_project(id: str):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        require_no_linked_dependents(s, id)
        if any(run.body.get('status') in ACTIVE or run.body.get('worker_in_flight') for run in records(s, 'run', id)):
            raise HTTPException(409, 'Cancel or finish active runs before moving this project to trash.')
        project.body = {**project.body, 'trashed_at': datetime.now(timezone.utc).isoformat()}
    return {'ok': True}
@app.post('/api/projects/{id}/restore')
def restore_project(id: str):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = s.get(Record, id, populate_existing=True)
        if not project or project.kind != 'project' or not project.body.get('trashed_at'):
            raise HTTPException(404, 'project not found')
        project.body = {k: v for k, v in project.body.items() if k != 'trashed_at'}
        s.flush()
        try:
            if linked_persistence._state(project) is not None:
                linked_persistence.read(s, id)
        except linked_persistence.LinkedConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        return serialize(project)
@app.post('/api/projects/{id}/open')
def record_project_open(id: str):
    # Reads and edits are not opens. Keep this explicit so background refreshes
    # cannot change the shared library's ordering.
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        project.body = {**project.body, 'last_opened_at': datetime.now(timezone.utc).isoformat()}
        return serialize(project)

@app.patch('/api/projects/{id}/cover')
def set_character_cover(id: str, body: CharacterCoverIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        if body.asset_id is not None:
            asset = s.get(Record, body.asset_id)
            if not asset or asset.kind != 'asset' or asset.project_id != id or asset.body.get('role') not in ('source', 'character', 'style', 'frame', 'output', 'finished') or not (DATA / 'assets' / asset.body.get('path', '')).is_file():
                raise HTTPException(400, 'Choose an available character image.')
        project.body = {**project.body, 'cover_asset_id': body.asset_id}
        return {'cover_asset_id': body.asset_id}

@app.get('/api/projects/{id}/cover-options')
def character_cover_options(id: str):
    with Session() as s:
        project = get(s, id, 'project')
        available = available_cover_assets(records(s, 'asset', id))
        selected = project.body.get('cover_asset_id')
        return {'assets': [serialize(asset) for asset in available],
                'selected_asset_id': selected,
                'selection_unavailable': bool(selected and not any(asset.id == selected for asset in available))}

@app.get('/api/projects/{id}')
def project(id: str):
    with Session() as s:
        s.connection().exec_driver_sql('BEGIN')
        p = get(s,id,'project')
        data = {kind+'s': [serialize(r) for r in records(s, kind, id)] for kind in ['card','asset','run']}
        visibility = records(s, 'history_visibility', id)
        data['cleared_run_ids'] = visibility[0].body.get('run_ids', []) if visibility else []
        archived_cards = records(s, 'archived_card', id)
        data['archived_cards'] = []
        sources = {row.id: row for row in records(s, 'saved_card')}
        for card, row in zip(data['cards'], records(s, 'card', id)):
            card['edit_version'] = library.version(row.body)
            card['saved_status'] = library.status(row.body, sources)
        for row in archived_cards:
            card = {**row.body, 'id': row.body['archived_card_id'],
                    'created': row.body.get('archived_card_created', row.created.isoformat())}
            card['edit_version'] = library.version(row.body)
            card['saved_status'] = library.status(row.body, sources)
            parent = card.get('parent_id')
            if card.get('archived_linked_parent'):
                card['parent_unavailable'] = bool(parent and parent not in {item['id'] for item in data['cards']})
            data['archived_cards'].append(card)
        cleared = {r.body['card_id']: r.body['output_ids'] for r in records(s, 'cleared_preview', id)}
        for card in data['cards']:
            if card['id'] in cleared: card['cleared_output_ids'] = cleared[card['id']]
        main_images = {r.body['card_id']: r.body['asset_id'] for r in records(s, 'card_preview', id)}
        for card in data['cards']:
            if card['id'] in main_images: card['main_image_id'] = main_images[card['id']]
        result = {**serialize(p), **data}
        direct_children = sum(1 for row in records(s, 'project')
                              if isinstance(row.body.get('variant'), dict)
                              and row.body['variant'].get('mode') == 'linked'
                              and row.body['variant'].get('parent_id') == id)
        if direct_children: result['linked_children'] = direct_children
        if isinstance(p.body.get('variant'), dict) and p.body['variant'].get('mode') == 'linked':
            try:
                view = linked_persistence.read(s, id)
                projected, card_ids = linked_persistence.project_cards(s, id, view)
            except linked_persistence.LinkedConflict as exc:
                raise HTTPException(409, str(exc)) from exc
            local_ids = {row.id for row in records(s, 'card', id)}
            result['instructions'] = view.resolved.fields['instructions']
            result['linked_version'] = view.version
            result['linked_fields'] = view.resolved.provenance['fields']
            for card in data['archived_cards']:
                parent = card.get('parent_id')
                card['parent_unavailable'] = bool(parent and parent not in view.resolved.cards)
            result['cards'] = []
            for origin, projected_id in card_ids.items():
                row = s.get(Record, origin)
                content = projected.resolved.cards[projected_id]
                card = {'id': projected_id, 'created': row.created.isoformat(), **content,
                        'edit_version': library.version(content), 'saved_status': library.status(content, sources),
                        'linked': {'origin_id': origin, 'inherited': origin not in local_ids,
                                   'provenance': view.resolved.provenance['cards'][origin]}}
                if projected_id in cleared: card['cleared_output_ids'] = cleared[projected_id]
                if projected_id in main_images: card['main_image_id'] = main_images[projected_id]
                result['cards'].append(card)
            local_assets = [asset for asset in data['assets'] if asset.get('role') not in linked_persistence.REFERENCE_ROLES]
            for origin, content in view.resolved.references.items():
                row = s.get(Record, origin)
                local_assets.append({'id': origin, 'created': row.created.isoformat(), **content,
                                     'linked': {'inherited': row.project_id != id, 'origin_id': origin}})
            result['assets'] = local_assets
        return result
@app.post('/api/projects/{id}/cards', status_code=201)
def create_card(id: str, body: CardIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s,id,'project')
        if linked_persistence._state(project) is not None:
            raise HTTPException(409, 'Use the linked card endpoint for this character.')
        data = body.model_dump(); validate_preset_source(s, data.get('preset_source'))
        r = Record(id=uuid4().hex,kind='card',project_id=id,body=data)
        validate_graph([serialize(c) for c in records(s,'card',id)] + [{'id': r.id, **r.body}]); mark_project_edited(s, id); s.add(r); s.flush()
        validate_linked_descendants(s, id)
        return serialize(r)

@app.post('/api/projects/{id}/linked-cards', status_code=201)
def create_linked_card(id: str, body: LinkedCardCreateIn):
    try:
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            project = get(s, id, 'project')
            if linked_persistence._state(project) is None:
                raise linked_persistence.LinkedConflict('Character is not linked.')
            view = linked_persistence.read(s, id)
            if view.version != body.expected_version:
                raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
            _, mapping = linked_persistence.project_cards(s, id, view)
            origins = {projected: origin for origin, projected in mapping.items()}
            data = body.model_dump(exclude={'expected_version'})
            validate_preset_source(s, data.get('preset_source'))
            parent = data.get('parent_id')
            if parent is not None:
                if parent not in origins:
                    raise linked_persistence.LinkedConflict('Choose a card in this character as the parent.')
                data['parent_id'] = origins[parent]
            card = Record(id=uuid4().hex, kind='card', project_id=id, body=data)
            s.add(card); s.flush()
            validate_linked_descendants(s, id)
            mark_project_edited(s, id)
            return {**serialize(card), 'parent_id': parent}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc
@app.put('/api/cards/{id}')
def edit_card(id: str, body: CardEditIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r = get(s,id,'card')
        if linked_persistence._state(get(s, r.project_id, 'project')) is not None:
            raise HTTPException(409, 'Use the linked card endpoint for this character.')
        if body.base_version is not None: library.check_card(r, body.base_version)
        data = body.model_dump(exclude={'base_version', 'saved_revision'})
        trusted = None
        if r.body.get('saved_source'):
            source = deepcopy(r.body['saved_source'])
            if body.saved_revision is not None:
                saved = get(s, source['saved_card_id'], 'saved_card')
                trusted = library.revision(saved, body.saved_revision)['card']
                source['revision'] = body.saved_revision
            data['saved_source'] = source
        elif body.saved_revision is not None:
            raise ValueError('This card has no saved source.')
        source_changed = data.get('preset_source') is not None and data['preset_source'] != r.body.get('preset_source')
        retain_preset_source(data, r.body, trusted)
        if source_changed: library.check_card(r, body.base_version)
        if 'export_options' not in body.model_fields_set:
            data['export_options'] = r.body.get('export_options')
        if 'provenance' in r.body:
            data['provenance'] = r.body['provenance']
        validate_graph([{'id': c.id, **(data if c.id == id else c.body)} for c in records(s,'card',r.project_id)])
        if r.body != data: mark_project_edited(s, r.project_id)
        r.body = data
        validate_linked_descendants(s, r.project_id)
        return serialize(r)

@app.put('/api/projects/{id}/linked-cards/{card_id}')
def edit_linked_local_card(id: str, card_id: str, body: LinkedCardEditIn):
    try:
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            project = get(s, id, 'project')
            if linked_persistence._state(project) is None:
                raise linked_persistence.LinkedConflict('Character is not linked.')
            if body.saved_revision is not None or body.base_version is not None:
                cards, _, origins, state = linked_batch_selection(s, project, [card_id], body.expected_version)
                current = next(card for card in cards if card.id == card_id)
                if body.base_version is not None: library.check_card(current, body.base_version)
                data = body.model_dump(exclude={'expected_version', 'base_version', 'saved_revision'})
                source = deepcopy(current.body.get('saved_source'))
                trusted = None
                if body.saved_revision is not None:
                    if not source: raise ValueError('This card has no saved source.')
                    saved = get(s, source['saved_card_id'], 'saved_card')
                    trusted = library.revision(saved, body.saved_revision)['card']
                    source['revision'] = body.saved_revision
                retain_preset_source(data, current.body, trusted)
                linked_apply_content(s, project, state, origins, current, data)
                if source != current.body.get('saved_source'):
                    linked_batch_set(s, project, state, origins, current, 'saved_source', source)
                linked_batch_finish(s, project, state)
                return {'id': card_id, 'version': linked_persistence.read(s, id).version}
            view = linked_persistence.read(s, id)
            if view.version != body.expected_version:
                raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
            _, mapping = linked_persistence.project_cards(s, id, view)
            origins = {projected: origin for origin, projected in mapping.items()}
            row = s.get(Record, card_id)
            if not row or row.kind != 'card' or row.project_id != id:
                view = linked_persistence.update_inherited_card(s, id, body.expected_version, card_id,
                                                                body.model_dump(exclude={'expected_version', 'base_version', 'saved_revision'}))
                mark_project_edited(s, id)
                return {'id': card_id, 'version': view.version}
            data = body.model_dump(exclude={'expected_version', 'base_version', 'saved_revision'})
            parent = data.get('parent_id')
            if parent is not None:
                if parent not in origins:
                    raise linked_persistence.LinkedConflict('Choose a card in this character as the parent.')
                data['parent_id'] = origins[parent]
            retain_preset_source(data, row.body)
            for key in ('saved_source', 'provenance'):
                if key in row.body: data[key] = deepcopy(row.body[key])
            row.body = data
            validate_linked_descendants(s, id)
            mark_project_edited(s, id)
            return {**serialize(row), 'parent_id': parent, 'version': linked_persistence.read(s, id).version}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc
@app.put('/api/cards/{id}/export-options')
def edit_card_export_options(id: str, body: CardExportOptionsIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        card = get(s, id, 'card')
        require_unlinked_card_operation(s, card.project_id)
        if body.base_version is not None: library.check_card(card, body.base_version)
        options = body.model_dump(exclude={'base_version'})
        if card.body.get('export_options') != options:
            mark_project_edited(s, card.project_id)
            card.body = {**card.body, 'export_options': options}
        sources = {row.id: row for row in records(s, 'saved_card')}
        return {**serialize(card), 'edit_version': library.version(card.body),
                'saved_status': library.status(card.body, sources)}
@app.post('/api/cards/{id}/preview/clear')
def clear_card_preview(id: str, body: ClearPreviewIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        card = get(s, id, 'card')
        outputs = {output for run in records(s, 'run', card.project_id) if run.body['card_id'] == id for output in run.body.get('outputs', [])}
        if not set(body.output_ids).issubset(outputs): raise ValueError('The card images have changed. Reopen the image and try again.')
        row = s.get(Record, 'cleared-preview-' + id)
        hidden = set(row.body['output_ids']) if row else set()
        data = {'card_id': id, 'output_ids': sorted(hidden | set(body.output_ids))}
        if row: row.body = data
        else: s.add(Record(id='cleared-preview-' + id, kind='cleared_preview', project_id=card.project_id, body=data))
        main = s.get(Record, 'card-preview-' + id)
        if main: s.delete(main)
        mark_project_edited(s, card.project_id)
    return {'ok': True}

def require_project_card(s, project_id, card_id):
    project = get(s, project_id, 'project')
    if linked_persistence._state(project) is None:
        card = get(s, card_id, 'card')
        if card.project_id != project_id: raise HTTPException(404, 'card not found')
        return
    try:
        view, _ = linked_persistence.project_cards(s, project_id, linked_persistence.read(s, project_id))
        if card_id not in view.resolved.cards: raise HTTPException(404, 'card not found')
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

@app.post('/api/projects/{id}/cards/{card_id}/preview/clear')
def clear_project_card_preview(id: str, card_id: str, body: ClearPreviewIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        require_project_card(s, id, card_id)
        outputs = {output for run in records(s, 'run', id) if run.body['card_id'] == card_id
                   for output in run.body.get('outputs', [])}
        if not set(body.output_ids).issubset(outputs):
            raise ValueError('The card images have changed. Reopen the image and try again.')
        row = s.get(Record, 'cleared-preview-' + card_id)
        hidden = set(row.body['output_ids']) if row else set()
        data = {'card_id': card_id, 'output_ids': sorted(hidden | set(body.output_ids))}
        if row: row.body = data
        else: s.add(Record(id='cleared-preview-' + card_id, kind='cleared_preview', project_id=id, body=data))
        main = s.get(Record, 'card-preview-' + card_id)
        if main: s.delete(main)
        mark_project_edited(s, id)
    return {'ok': True}

@app.post('/api/projects/{id}/cards/{card_id}/main-image')
def set_project_card_main_image(id: str, card_id: str, body: MainImageIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        require_project_card(s, id, card_id)
        asset = get(s, body.asset_id, 'asset')
        if not asset.body.get('run_id'):
            raise ValueError('Choose an available image from this card.')
        run = get(s, asset.body['run_id'], 'run')
        if asset.project_id != id or run.body['card_id'] != card_id or asset.id not in run.body['outputs']:
            raise ValueError('Choose an available image from this card.')
        if asset.body['role'] != 'output' or not (DATA / 'assets' / asset.body['path']).is_file():
            raise ValueError('This image is no longer available.')
        row = s.get(Record, 'card-preview-' + card_id)
        data = {'card_id': card_id, 'asset_id': asset.id}
        if row: row.body = data
        else: s.add(Record(id='card-preview-' + card_id, kind='card_preview', project_id=id, body=data))
        mark_project_edited(s, id)
    return {'ok': True}
@app.post('/api/cards/{id}/main-image')
def set_card_main_image(id: str, body: MainImageIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        card = get(s, id, 'card')
        asset = get(s, body.asset_id, 'asset')
        if not asset.body.get('run_id'):
            raise ValueError('Choose an available image from this card.')
        run = get(s, asset.body.get('run_id'), 'run')
        if asset.project_id != card.project_id or run.body['card_id'] != id or asset.id not in run.body['outputs']:
            raise ValueError('Choose an available image from this card.')
        if asset.body['role'] != 'output' or not (DATA / 'assets' / asset.body['path']).is_file():
            raise ValueError('This image is no longer available.')
        row = s.get(Record, 'card-preview-' + id)
        data = {'card_id': id, 'asset_id': asset.id}
        if row: row.body = data
        else: s.add(Record(id='card-preview-' + id, kind='card_preview', project_id=card.project_id, body=data))
        mark_project_edited(s, card.project_id)
    return {'ok': True}

@app.post('/api/cards/{id}/generate', status_code=201)
def generate_card_from_scratch(id: str):
    with Session() as s:
        card = get(s, id, 'card')
        return submit(s, card.project_id, [id], new_series=True)
@app.post('/api/projects/{id}/cards/{card_id}/generate', status_code=201)
def generate_project_card_from_scratch(id: str, card_id: str):
    with Session() as s:
        return submit(s, id, [card_id], new_series=True)
@app.delete('/api/cards/{id}')
def delete_card(id: str):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r = get(s,id,'card')
        if linked_persistence._state(get(s, r.project_id, 'project')) is not None:
            raise HTTPException(409, 'Use the linked card endpoint for this character.')
        if any(c.body.get('parent_id') == id for c in records(s,'card',r.project_id)): raise ValueError('Disconnect dependent cards first.')
        mark_project_edited(s, r.project_id)
        archive_card(s, r)
    return {'ok': True}

@app.post('/api/projects/{id}/linked-cards/{card_id}/remove')
def remove_linked_local_card(id: str, card_id: str, body: LinkedDetachIn):
    try:
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            project = get(s, id, 'project')
            if linked_persistence._state(project) is None:
                raise linked_persistence.LinkedConflict('Character is not linked.')
            if linked_persistence.read(s, id).version != body.expected_version:
                raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
            card = s.get(Record, card_id)
            if card is None or card.kind != 'card' or card.project_id != id:
                raise linked_persistence.LinkedConflict('Hide inherited cards instead of deleting them.')
            archive_card(s, card)
            s.flush()
            validate_linked_descendants(s, id)
            mark_project_edited(s, id)
            return {'version': linked_persistence.read(s, id).version}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

def archive_card(s, card):
    require_no_linked_dependents(s, card.project_id, card.id, 'card')
    linked_parent = bool(card.body.get('parent_id') and linked_persistence._state(get(s, card.project_id, 'project')) is not None)
    s.add(Record(kind='archived_card', project_id=card.project_id,
                 body={**card.body, 'archived_card_id': card.id,
                       'archived_card_created': card.created.isoformat(),
                       **({'archived_linked_parent': True} if linked_parent else {}),
                       'archived_at': datetime.now(timezone.utc).isoformat()}))
    s.delete(card)

@app.post('/api/projects/{id}/archived-cards/{card_id}/save', status_code=201)
def save_archived_card(id: str, card_id: str, body: ArchivedCardActionIn | None = None):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        archived = next((row for row in records(s, 'archived_card', id)
                         if row.body.get('archived_card_id') == card_id), None)
        if archived is None: raise HTTPException(404, 'archived card not found')
        if linked_persistence._state(project) is not None:
            check_linked_archived_card(s, project, archived, body)
            data = card_data(archived)
            data['parent_id'] = None
            saved = Record(kind='saved_card', body={'card': data, 'connection_metadata': None})
            s.add(saved); s.flush()
            archived.body = {**archived.body, 'saved_source': {'saved_card_id': saved.id, 'revision': 1}}
            mark_project_edited(s, id)
            return library.detail(saved)
        saved = save_card_record(s, project, archived, False)
        s.flush()
        return library.detail(saved)

@app.post('/api/projects/{id}/archived-cards/{card_id}/restore')
def restore_archived_card(id: str, card_id: str, request: ArchivedCardActionIn | None = None):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        archived = next((row for row in records(s, 'archived_card', id)
                         if row.body.get('archived_card_id') == card_id), None)
        if archived is None: raise HTTPException(404, 'archived card not found')
        body = {key: value for key, value in archived.body.items()
                if key not in ('archived_card_id', 'archived_card_created', 'archived_at', 'archived_linked_parent')}
        if linked_persistence._state(project) is not None:
            view = check_linked_archived_card(s, project, archived, request)
            if body.get('parent_id') and body['parent_id'] not in view.resolved.cards:
                if not request.disconnect_missing_parent:
                    raise HTTPException(409, 'The original parent is unavailable. Restore it first or confirm restoring without the connection.')
                body['parent_id'] = None
            if s.get(Record, card_id) is not None:
                raise HTTPException(409, 'This card identity is already in use.')
            created = datetime.fromisoformat(archived.body['archived_card_created'])
            s.add(Record(id=card_id, kind='card', project_id=id, body=body, created=created))
            s.delete(archived)
            s.flush()
            validate_linked_descendants(s, id)
            mark_project_edited(s, id)
            return {'ok': True}
        active = records(s, 'card', id)
        if body.get('parent_id') and not any(card.id == body['parent_id'] for card in active):
            if archived.body.get('archived_linked_parent') and (request is None or not request.disconnect_missing_parent):
                raise HTTPException(409, 'The original parent is unavailable. Restore it first or confirm restoring without the connection.')
            body['parent_id'] = None
        validate_graph([serialize(card) for card in active] + [{'id': card_id, **body}])
        created = datetime.fromisoformat(archived.body['archived_card_created'])
        s.add(Record(id=card_id, kind='card', project_id=id, body=body, created=created))
        s.delete(archived)
        mark_project_edited(s, id)
        validate_linked_descendants(s, id)
    return {'ok': True}

def check_linked_archived_card(s, project, archived, request):
    if request is None: raise HTTPException(409, 'Reload the linked character before updating this archived card.')
    try:
        view = linked_persistence.read(s, project.id)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    if request.expected_version != view.version:
        raise HTTPException(409, 'Linked character changed. Reload and try again.')
    library.check_card(archived, request.base_version)
    return view

@app.delete('/api/projects/{id}/archived-cards/{card_id}')
def permanently_delete_archived_card(id: str, card_id: str):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        get(s, id, 'project')
        archived = next((row for row in records(s, 'archived_card', id)
                         if row.body.get('archived_card_id') == card_id), None)
        if archived is None: raise HTTPException(404, 'archived card not found')
        dependents = [row for row in records(s, 'archived_card', id)
                      if row.body.get('parent_id') == card_id]
        if dependents:
            raise HTTPException(409, 'Permanently delete or restore dependent archived cards first.')
        if any(run.body.get('card_id') == card_id and
               (run.body.get('status') in ACTIVE or run.body.get('worker_in_flight'))
               for run in records(s, 'run', id)):
            raise HTTPException(409, 'Finish or cancel active runs before permanently deleting this card.')
        s.delete(archived)
        mark_project_edited(s, id)
    return {'ok': True}

def selected_cards(s, project_id, ids):
    require_unlinked_card_operation(s, project_id)
    cards = records(s, 'card', project_id)
    selected = set(ids)
    if not selected.issubset({card.id for card in cards}):
        raise ValueError('All selected cards must belong to this character.')
    return cards, selected

def linked_batch_selection(s, project, ids, expected_version):
    """Resolve a batch once under the write lock; never mutate source records."""
    try:
        view = linked_persistence.read(s, project.id)
        if view.version != expected_version:
            raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
        projected, identities = linked_persistence.project_cards(s, project.id, view)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    selected = set(ids)
    if not selected.issubset(projected.resolved.cards):
        raise ValueError('All selected cards must belong to this character.')
    origins = {value: key for key, value in identities.items()}
    cards = [Record(id=card_id, kind='card', project_id=project.id, body=deepcopy(data),
                    created=get(s, origins[card_id], 'card').created)
             for card_id, data in projected.resolved.cards.items()]
    return cards, selected, origins, deepcopy(project.body['variant'])

def linked_batch_set(s, project, state, origins, card, field, value):
    origin = origins[card.id]
    if origin == card.id:
        row = get(s, origin, 'card')
        row.body = {**row.body, field: deepcopy(value)}
    else:
        entries = state['cards']['overrides'].setdefault(origin, {})
        entries[field] = {'mode': 'override', 'value': deepcopy(value)}
    card.body = {**card.body, field: deepcopy(value)}

def linked_batch_finish(s, project, state):
    project.body = {**project.body, 'variant': state}
    s.flush()
    validate_linked_descendants(s, project.id)
    mark_project_edited(s, project.id)

def linked_apply_content(s, project, state, origins, card, data):
    """Apply verified effective fields locally while retaining unchanged modes."""
    current = CardIn.model_validate({key: card.body[key] for key in CardIn.model_fields if key in card.body}).model_dump()
    for field in CardIn.model_fields:
        value = data[field]
        if value == current[field]: continue
        if field == 'parent_id' and value is not None:
            if value not in origins: raise ValueError('Choose a card in this character as the parent.')
            value = origins[value]
        linked_batch_set(s, project, state, origins, card, field, value)

def batch_connection(project, card, by_id, include_connection):
    parent = by_id.get(card.body.get('parent_id')) if include_connection else None
    if parent is None:
        return None
    return {'source_project_id': project.id, 'source_project_name': project.body['name'],
            'source_card_id': card.id, 'parent_card': {'id': parent.id, **deepcopy(parent.body)}}

def batch_save_linked_card(s, project, state, origins, card, by_id, include_connection):
    data = card_data(card)
    data['parent_id'] = None
    saved = Record(kind='saved_card', body={'card': data,
                   'connection_metadata': batch_connection(project, card, by_id, include_connection)})
    s.add(saved)
    s.flush()
    linked_batch_set(s, project, state, origins, card, 'saved_source', {'saved_card_id': saved.id, 'revision': 1})
    return saved

@app.post('/api/projects/{id}/cards/batch-tags')
def batch_tag_cards(id: str, body: BatchTagIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        if linked_persistence._state(project) is not None:
            try:
                view = linked_persistence.read(s, id)
                if body.expected_version != view.version:
                    raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
                projected, identities = linked_persistence.project_cards(s, id, view)
                selected = set(body.card_ids)
                if not selected.issubset(projected.resolved.cards):
                    raise ValueError('All selected cards must belong to this character.')
                origins = {value: key for key, value in identities.items()}
                state = deepcopy(project.body['variant'])
                changed = False
                for card_id in selected:
                    tags = projected.resolved.cards[card_id].get('tags', [])
                    matches = [tag for tag in tags if tag.casefold() == body.tag.casefold()]
                    updated = tags + [body.tag] if body.action == 'add' and not matches else [tag for tag in tags if tag.casefold() != body.tag.casefold()] if body.action == 'remove' else tags
                    if len(updated) > 50: raise ValueError('A card cannot have more than 50 tags.')
                    if updated == tags: continue
                    origin = origins[card_id]
                    if origin == card_id:
                        card = get(s, origin, 'card')
                        card.body = {**card.body, 'tags': updated}
                    else:
                        entries = state['cards']['overrides'].setdefault(origin, {})
                        entries['tags'] = {'mode': 'override', 'value': updated}
                    changed = True
                if changed:
                    # Check the token before flushing local changes, then validate the entire family.
                    project.body = {**project.body, 'variant': state}
                    s.flush()
                    linked_persistence.read(s, id)
                    validate_linked_descendants(s, id)
                    mark_project_edited(s, id)
                return {'ok': True}
            except linked_persistence.LinkedConflict as exc:
                raise HTTPException(409, str(exc)) from exc
        cards, selected = selected_cards(s, id, body.card_ids)
        changed = False
        for card in cards:
            if card.id not in selected: continue
            tags = card.body.get('tags', [])
            matches = [tag for tag in tags if tag.casefold() == body.tag.casefold()]
            updated = tags + [body.tag] if body.action == 'add' and not matches else [tag for tag in tags if tag.casefold() != body.tag.casefold()] if body.action == 'remove' else tags
            if len(updated) > 50: raise ValueError('A card cannot have more than 50 tags.')
            if updated != tags:
                card.body = {**card.body, 'tags': updated}
                changed = True
        if changed: mark_project_edited(s, id)
    return {'ok': True}

@app.post('/api/projects/{id}/cards/batch-delete')
def batch_delete_cards(id: str, body: BatchCardsIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        if linked_persistence._state(project) is not None:
            cards, selected, origins, state = linked_batch_selection(s, project, body.card_ids, body.expected_version)
            if any(card.id not in selected and card.body.get('parent_id') in selected for card in cards):
                raise ValueError('Disconnect dependent cards first, or select them too.')
            for card in cards:
                if card.id not in selected: continue
                origin = origins[card.id]
                if origin == card.id:
                    archive_card(s, get(s, origin, 'card'))
                else:
                    state['cards']['hidden'].append(origin)
            linked_batch_finish(s, project, state)
            return {'ok': True}
        cards, selected = selected_cards(s, id, body.card_ids)
        if any(card.id not in selected and card.body.get('parent_id') in selected for card in cards):
            raise ValueError('Disconnect dependent cards first, or select them too.')
        for card in cards:
            if card.id in selected: archive_card(s, card)
        mark_project_edited(s, id)
    return {'ok': True}

@app.post('/api/projects/{id}/cards/batch-export-options')
def batch_edit_export_options(id: str, body: BatchExportOptionsIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        if linked_persistence._state(project) is not None:
            cards, selected, origins, state = linked_batch_selection(s, project, body.card_ids, body.expected_version)
            if body.base_versions is not None:
                if set(body.base_versions) != selected:
                    raise ValueError('Export settings draft does not match the selected cards.')
                for card in cards:
                    if card.id in selected: library.check_card(card, body.base_versions[card.id])
            options = body.export_options.model_dump() if body.export_options is not None else None
            changed = False
            for card in cards:
                if card.id in selected and card.body.get('export_options') != options:
                    linked_batch_set(s, project, state, origins, card, 'export_options', options)
                    changed = True
            if changed: linked_batch_finish(s, project, state)
            return {'ok': True}
        cards, selected = selected_cards(s, id, body.card_ids)
        if body.base_versions is not None:
            if set(body.base_versions) != selected:
                raise ValueError('Export settings draft does not match the selected cards.')
            for card in cards:
                if card.id in selected:
                    library.check_card(card, body.base_versions[card.id])
        options = body.export_options.model_dump() if body.export_options is not None else None
        changed = False
        for card in cards:
            if card.id not in selected:
                continue
            if card.body.get('export_options') != options:
                card.body = {**card.body, 'export_options': options}
                changed = True
        if changed:
            mark_project_edited(s, id)
    return {'ok': True}

@app.get('/api/saved-cards')
def saved_cards(include_archived: bool = False):
    with Session() as s:
        return [library.detail(card) for card in records(s, 'saved_card') if include_archived or not card.body.get('archived_at')]

@app.get('/api/saved-cards/{id}')
def saved_card_detail(id: str):
    with Session() as s: return library.detail(get(s, id, 'saved_card'))
@app.post('/api/saved-cards', status_code=201)
def save_card(body: SavedCardIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        card = get(s, body.card_id, 'card')
        project = get(s, card.project_id, 'project')
        saved = save_card_record(s, project, card, body.include_connection, body.title)
        s.flush()
        return library.detail(saved)
def card_data(card):
    return CardIn.model_validate({k: v for k, v in card.body.items() if k in CardIn.model_fields}).model_dump()

def save_card_record(s, project, card, include_connection, title=None):
    require_unlinked_card_operation(s, project.id)
    data = card_data(card)
    if title is not None: data['title'] = title
    connection = None
    if include_connection and data['parent_id']:
        parent = get(s, data['parent_id'], 'card')
        if parent.project_id != card.project_id:
            raise ValueError('Parent card must belong to this project.')
        connection = {'source_project_id': project.id, 'source_project_name': project.body['name'],
                      'source_card_id': card.id, 'parent_card': serialize(parent)}
    data['parent_id'] = None
    saved = Record(kind='saved_card', body={'card': data, 'connection_metadata': connection})
    s.add(saved); s.flush()
    card.body = {**card.body, 'saved_source': {'saved_card_id': saved.id, 'revision': 1}}
    mark_project_edited(s, card.project_id)
    return saved

@app.post('/api/projects/{id}/cards/batch-save', status_code=201)
def batch_save_cards(id: str, body: BatchSaveCardsIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        if linked_persistence._state(project) is not None:
            cards, selected, origins, state = linked_batch_selection(s, project, body.card_ids, body.expected_version)
            by_id = {card.id: card for card in cards}
            saved = [batch_save_linked_card(s, project, state, origins, card, by_id, body.include_connection)
                     for card in cards if card.id in selected]
            linked_batch_finish(s, project, state)
            return [serialize(card) for card in saved]
        cards, selected = selected_cards(s, id, body.card_ids)
        saved = [save_card_record(s, project, card, body.include_connection) for card in cards if card.id in selected]
        s.flush()
        return [serialize(card) for card in saved]

@app.post('/api/projects/{id}/cards/batch-save-review')
def batch_save_review(id: str, body: BatchSaveReviewIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        ids = [decision.card_id for decision in body.decisions]
        if len(set(ids)) != len(ids): raise ValueError('Each card must appear only once.')
        project = get(s, id, 'project')
        linked = linked_persistence._state(project) is not None
        if linked:
            cards, selected, origins, state = linked_batch_selection(s, project, ids, body.expected_version)
        else:
            cards, selected = selected_cards(s, id, ids)
        by_id = {card.id: card for card in cards if card.id in selected}
        all_by_id = {card.id: card for card in cards}
        sources = {row.id: row for row in records(s, 'saved_card')}
        revising = set()
        for decision in body.decisions:
            card = by_id[decision.card_id]
            library.check_card(card, decision.base_card_version)
            source = card.body.get('saved_source')
            if source != (decision.source.model_dump() if decision.source else None):
                raise HTTPException(409, 'A card source changed. Reopen the review and try again.')
            saved = sources.get(source['saved_card_id']) if source else None
            latest = library.revisions(saved)[-1]['revision'] if saved else None
            if latest != decision.latest_revision:
                raise HTTPException(409, 'A saved card changed. Reopen the review and try again.')
            if saved and bool(saved.body.get('archived_at')) != decision.source_archived:
                raise HTTPException(409, 'A saved card archive status changed. Reopen the review and try again.')
            if decision.action != 'revision': continue
            if not saved or saved.body.get('archived_at'):
                raise HTTPException(409, 'The saved card is missing or archived. Reopen the review.')
            library.revision(saved, source['revision'])
            if saved.id in revising: raise ValueError('Only one selected card can revise the same saved card.')
            revising.add(saved.id)
            stale = source['revision'] != latest
            if stale and not decision.allow_stale: raise HTTPException(409, 'Confirm saving an older copy as the latest revision.')
            if not stale and library.content(card.body) == library.content(saved.body['card']):
                raise ValueError('This copy already matches the latest saved revision.')
        counts = {'new': 0, 'revision': 0, 'skip': 0}
        for decision in body.decisions:
            card = by_id[decision.card_id]
            counts[decision.action] += 1
            if decision.action == 'new':
                if linked:
                    batch_save_linked_card(s, project, state, origins, card, all_by_id, body.include_connection)
                else:
                    save_card_record(s, project, card, body.include_connection)
            elif decision.action == 'revision':
                saved = sources[card.body['saved_source']['saved_card_id']]
                if linked:
                    connection = batch_connection(project, card, all_by_id, body.include_connection)
                else:
                    draft = SavedDraftIn(card=CardIn.model_validate(card_data(card)), include_connection=body.include_connection)
                    connection = saved_connection(s, draft, card)
                number = library.append(saved, card.body, connection)
                if linked:
                    linked_batch_set(s, project, state, origins, card, 'saved_source', {'saved_card_id': saved.id, 'revision': number})
                else:
                    card.body = {**card.body, 'saved_source': {'saved_card_id': saved.id, 'revision': number}}
                    mark_project_edited(s, id)
        if linked and counts['new'] + counts['revision']:
            linked_batch_finish(s, project, state)
        return counts

@app.post('/api/projects/{id}/cards/batch-template', status_code=201)
def batch_save_template(id: str, body: BatchTemplateIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        linked = linked_persistence._state(project) is not None
        if linked:
            cards, selected, origins, state = linked_batch_selection(s, project, body.card_ids, body.expected_version)
        else:
            cards, selected = selected_cards(s, id, body.card_ids)
        by_id = {card.id: card for card in cards}
        validate_graph([serialize(card) for card in cards])
        if body.parent_policy == 'include':
            pending = list(selected)
            while pending:
                parent = by_id[pending.pop()].body.get('parent_id')
                if parent and parent not in selected:
                    selected.add(parent)
                    pending.append(parent)
        template_cards = []
        for card in cards:
            if card.id not in selected: continue
            data = card_data(card)
            external_parent = data['parent_id'] and data['parent_id'] not in selected
            if external_parent and body.parent_policy == 'require_selected':
                raise ValueError('A selected card has an unselected parent. Choose how to handle it.')
            if external_parent: data['parent_id'] = None
            if linked:
                batch_save_linked_card(s, project, state, origins, card, by_id, bool(data['parent_id']))
            else:
                save_card_record(s, project, card, bool(data['parent_id']))
            template_cards.append({'id': card.id, **data, 'saved_source': deepcopy(card.body['saved_source'])})
        validate_graph(template_cards)
        template = Record(kind='card_template', body={'name': body.name, 'cards': template_cards})
        s.add(template); s.flush()
        if linked: linked_batch_finish(s, project, state)
        return {'id': template.id, 'name': body.name, 'builtin': False, 'card_count': len(template_cards)}
def saved_draft_card(s, body):
    if not body.card_id: return None
    card = get(s, body.card_id, 'card')
    require_unlinked_card_operation(s, card.project_id)
    library.check_card(card, body.base_card_version)
    if body.card.parent_id != card.body.get('parent_id'):
        raise ValueError('Saved-card editing must preserve the card connection.')
    return card


def saved_connection(s, body, card):
    if not body.include_connection or not body.card.parent_id: return None
    if card:
        parent = get(s, body.card.parent_id, 'card')
        project = get(s, card.project_id, 'project')
        if parent.project_id != card.project_id: raise ValueError('Parent card must belong to this project.')
        return {'source_project_id': project.id, 'source_project_name': project.body['name'],
                'source_card_id': card.id, 'parent_card': serialize(parent)}
    # Template-local IDs are informational, never looked up as project cards.
    return {'parent_card': {'id': body.card.parent_id, 'title': body.parent_title or body.card.parent_id}}


def link_saved_draft(s, card, body, saved, number, trusted=None):
    if card:
        content = body.card.model_dump()
        retain_preset_source(content, card.body, trusted)
        data = {**card.body, **content, 'saved_source': {'saved_card_id': saved.id, 'revision': number}}
        validate_graph([{'id': c.id, **(data if c.id == card.id else c.body)} for c in records(s, 'card', card.project_id)])
        card.body = data
        mark_project_edited(s, card.project_id)
        validate_linked_descendants(s, card.project_id)


@app.post('/api/saved-cards/drafts', status_code=201)
def save_card_draft(body: SavedDraftIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        if body.project_id is not None:
            if not body.card_id: raise ValueError('Choose a card in this character.')
            project = get(s, body.project_id, 'project')
            if linked_persistence._state(project) is None: raise HTTPException(409, 'Character is not linked.')
            cards, _, origins, state = linked_batch_selection(s, project, [body.card_id], body.expected_version)
            card = next(card for card in cards if card.id == body.card_id)
            library.check_card(card, body.base_card_version)
            data = body.card.model_dump()
            if data['parent_id'] != card.body.get('parent_id'):
                raise ValueError('Saved-card editing must preserve the card connection.')
            retain_preset_source(data, card.body)
            saved_data = {**data, 'title': body.saved_title or data['title']}
            saved = Record(kind='saved_card', body={'card': library.content(saved_data),
                           'connection_metadata': batch_connection(project, card, {item.id: item for item in cards}, body.include_connection)})
            s.add(saved); s.flush()
            linked_apply_content(s, project, state, origins, card, data)
            linked_batch_set(s, project, state, origins, card, 'saved_source', {'saved_card_id': saved.id, 'revision': 1})
            linked_batch_finish(s, project, state)
            return library.detail(saved)
        card = saved_draft_card(s, body)
        data = body.card.model_dump()
        if card: retain_preset_source(data, card.body)
        else: validate_preset_source(s, data.get('preset_source'), allow_archived=True)
        saved = Record(kind='saved_card', body={'card': library.content(data),
                       'connection_metadata': saved_connection(s, body, card)})
        s.add(saved); s.flush()
        link_saved_draft(s, card, body, saved, 1)
        return library.detail(saved)


@app.put('/api/saved-cards/{id}')
def save_card_revision(id: str, body: SavedRevisionIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        saved = get(s, id, 'saved_card')
        if saved.body.get('archived_at'): raise HTTPException(409, 'Restore the archived saved card before saving a revision.')
        library.check_base(saved, body.base_revision)
        original = library.revision(saved, body.source_revision)
        if body.project_id is not None:
            if not body.card_id: raise ValueError('Choose a card in this character.')
            project = get(s, body.project_id, 'project')
            if linked_persistence._state(project) is None: raise HTTPException(409, 'Character is not linked.')
            cards, _, origins, state = linked_batch_selection(s, project, [body.card_id], body.expected_version)
            card = next(card for card in cards if card.id == body.card_id)
            library.check_card(card, body.base_card_version)
            source = card.body.get('saved_source') or {}
            if source.get('saved_card_id') != id: raise HTTPException(409, 'The card source has changed. Reopen it before saving.')
            stale = body.source_revision != body.base_revision or source.get('revision') != body.base_revision
            if stale and not body.allow_stale: raise HTTPException(409, 'Confirm saving an older copy as the latest revision.')
            data = body.card.model_dump()
            if data['parent_id'] != card.body.get('parent_id'):
                raise ValueError('Saved-card editing must preserve the card connection.')
            retain_preset_source(data, original['card'], card.body)
            if not stale and library.content(data) == library.content(saved.body['card']):
                raise ValueError('This copy already matches the latest saved revision.')
            connection = batch_connection(project, card, {item.id: item for item in cards}, body.include_connection)
            number = library.append(saved, data, connection)
            linked_apply_content(s, project, state, origins, card, data)
            linked_batch_set(s, project, state, origins, card, 'saved_source', {'saved_card_id': id, 'revision': number})
            linked_batch_finish(s, project, state)
            return library.detail(saved)
        card = saved_draft_card(s, body)
        if card and card.body.get('saved_source', {}).get('saved_card_id') != id:
            raise HTTPException(409, 'The card source has changed. Reopen it before saving.')
        stale = body.source_revision != body.base_revision or (card and card.body['saved_source']['revision'] != body.base_revision)
        if stale and not body.allow_stale: raise HTTPException(409, 'Confirm saving an older copy as the latest revision.')
        data = library.content(body.card.model_dump())
        retain_preset_source(data, original['card'], card.body if card else None)
        if not stale and data == library.content(saved.body['card']): raise ValueError('This copy already matches the latest saved revision.')
        connection = saved_connection(s, body, card)
        if not card and not body.card.parent_id and body.include_connection:
            connection = library.revision(saved, body.source_revision).get('connection_metadata')
        number = library.append(saved, data, connection)
        link_saved_draft(s, card, body, saved, number, original['card'])
        return library.detail(saved)


@app.post('/api/saved-cards/{id}/revisions/{revision}/restore')
def restore_saved_revision(id: str, revision: int, body: SavedRestoreIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        saved = get(s, id, 'saved_card')
        if saved.body.get('archived_at'): raise HTTPException(409, 'Restore the archived saved card first.')
        library.check_base(saved, body.base_revision)
        item = library.revision(saved, revision)
        library.append(saved, item['card'], item.get('connection_metadata'))
        return library.detail(saved)


@app.delete('/api/saved-cards/{id}')
def delete_saved_card(id: str):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        saved = get(s, id, 'saved_card')
        saved.body = {**saved.body, 'archived_at': datetime.now(timezone.utc).isoformat()}
    return {'ok': True}


@app.post('/api/saved-cards/{id}/restore')
def restore_saved_card(id: str):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        saved = get(s, id, 'saved_card')
        saved.body = {k: v for k, v in saved.body.items() if k != 'archived_at'}
        return library.detail(saved)


@app.post('/api/projects/{id}/saved-cards/{saved_id}', status_code=201)
def add_saved_card(id: str, saved_id: str, body: SavedAddIn = Body(default_factory=SavedAddIn)):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        linked_view = None
        if linked_persistence._state(project) is not None:
            try:
                linked_view = linked_persistence.read(s, id)
                if body.expected_version != linked_view.version:
                    raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
            except linked_persistence.LinkedConflict as exc:
                raise HTTPException(409, str(exc)) from exc
        saved = get(s, saved_id, 'saved_card')
        if saved.body.get('archived_at'): raise HTTPException(404, 'Restore the archived saved card before adding copies.')
        number = body.revision or library.revisions(saved)[-1]['revision']
        data = library.content(library.revision(saved, number)['card'])
        data['saved_source'] = {'saved_card_id': saved.id, 'revision': number}
        card = Record(id=uuid4().hex, kind='card', project_id=id, body=data)
        existing = ([{'id': key, **value} for key, value in linked_view.resolved.cards.items()] if linked_view is not None
                    else [serialize(c) for c in records(s, 'card', id)])
        validate_graph(existing + [{'id': card.id, **data}])
        mark_project_edited(s, id)
        s.add(card); s.flush()
        validate_linked_descendants(s, id)
        return serialize(card)
@app.get('/api/card-templates')
def card_templates():
    with Session() as s:
        sources = {row.id: row for row in records(s, 'saved_card')}
        return [{'id': 'basic', 'name': 'Basic', 'builtin': True, 'card_count': len(builtin_presets.items())},
                *[{'id': t.id, 'name': t.body['name'], 'builtin': False, 'card_count': len(t.body['cards']),
                   'saved_card_changes': library.changed_count(t.body['cards'], sources)} for t in records(s, 'card_template')]]

def basic_template_cards():
    result = []
    with Session() as s:
        for item in builtin_presets.items():
            revision = item['revisions'][-1]
            preset = revision['preset']
            provider = preset.get('provider') or ('comfyui' if preset.get('workflow_id') else 'openai')
            if provider == 'openai':
                model = preset.get('model_override') or settings(s)['openai_model'] or effective_openai_default(s)
                defaults = {key: deepcopy(definition['default']) for key, definition in parameter_definitions('openai', model).items() if 'default' in definition}
            else: defaults = {}
            data = {'title': preset['title'], 'prompt': preset['prompt'], 'provider': provider,
                    'model_override': preset.get('model_override'), 'workflow_id': preset.get('workflow_id'),
                    'parameters': {**defaults, **(preset.get('parameters') or {})},
                    'tags': deepcopy(preset.get('tags') or []), 'export_options': deepcopy(preset.get('export_options')),
                    'preset_source': {'preset_id': item['id'], 'revision': revision['revision']}}
            result.append({'id': item['id'][8:], **CardIn.model_validate(data).model_dump()})
    return result

def normalized_template_cards(cards):
    return [{'id': card['id'], **library.content(card), 'parent_id': card.get('parent_id'),
             **({'saved_source': deepcopy(card['saved_source'])} if card.get('saved_source') else {})} for card in cards]


def validate_template_sources(s, cards):
    sources = {row.id: row for row in records(s, 'saved_card')}
    for card in cards:
        library.validate_source(card.get('saved_source'), sources)
        validate_preset_source(s, card.get('preset_source'), allow_archived=True)


def template_revisions(template):
    revisions = template.body.get('revisions') or [{'revision': 1, 'cards': template.body['cards']}]
    return [{'revision': item['revision'], 'cards': normalized_template_cards(item['cards'])} for item in revisions]

def template_detail(template):
    if template is None:
        cards = basic_template_cards()
        return {'id': 'basic', 'name': 'Basic', 'builtin': True, 'card_count': len(cards),
                'revision': 1, 'cards': cards, 'revisions': [{'revision': 1, 'cards': deepcopy(cards)}]}
    revisions = template_revisions(template)
    cards = normalized_template_cards(template.body['cards'])
    return {'id': template.id, 'name': template.body['name'], 'builtin': False,
            'card_count': len(cards), 'revision': revisions[-1]['revision'],
            'cards': cards, 'revisions': revisions}

def editable_template(s, id):
    if id == 'basic': raise HTTPException(403, 'Basic is read-only.')
    return get(s, id, 'card_template')

def preset_update_target(s, kind, id, card_id):
    if kind == 'card':
        row = get(s, id, 'card')
        return row, row.body
    if kind == 'saved':
        row = get(s, id, 'saved_card')
        if row.body.get('archived_at'): raise HTTPException(409, 'Restore the saved card before updating it.')
        return row, row.body['card']
    if kind == 'template':
        row = editable_template(s, id)
        card = next((item for item in row.body['cards'] if item['id'] == card_id), None)
        if card is None: raise HTTPException(404, 'Card set card not found.')
        return row, card
    raise HTTPException(404, 'Preset update target not found.')

@app.get('/api/projects/{id}/linked-cards/{card_id}/preset-update')
def preview_linked_preset_update(id: str, card_id: str):
    with Session() as s:
        s.connection().exec_driver_sql('BEGIN')
        project = get(s, id, 'project')
        if linked_persistence._state(project) is None: raise HTTPException(409, 'Character is not linked.')
        try:
            view = linked_persistence.read(s, id)
            projected, _ = linked_persistence.project_cards(s, id, view)
        except linked_persistence.LinkedConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        card = projected.resolved.cards.get(card_id)
        if card is None: raise HTTPException(404, 'Card not found in this character.')
        return {**preset_updates.review(s, card), 'base_version': view.version, 'title': card['title']}

@app.post('/api/projects/{id}/linked-cards/{card_id}/preset-update')
def apply_linked_preset_update(id: str, card_id: str, body: PresetUpdateIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        if linked_persistence._state(project) is None: raise HTTPException(409, 'Character is not linked.')
        cards, _, origins, state = linked_batch_selection(s, project, [card_id], body.base_version)
        card = next(card for card in cards if card.id == card_id)
        source = card.body.get('preset_source') or {}
        guard = builtin_presets.read_guard() if source.get('preset_id', '').startswith('builtin:') else nullcontext()
        with guard:
            updated = preset_updates.apply(s, card.body, body.target_revision, body.selected, body.confirm_resets, body.preset_version)
            data = CardIn.model_validate({key: updated[key] for key in CardIn.model_fields if key in updated}).model_dump()
            linked_apply_content(s, project, state, origins, card, data)
            linked_batch_finish(s, project, state)
            version = linked_persistence.read(s, id).version
            s.commit()
            return {'id': card_id, 'version': version}

@app.get('/api/preset-updates/{kind}/{id}')
def preview_preset_update(kind: str, id: str, card_id: str | None = None):
    with Session() as s:
        row, card = preset_update_target(s, kind, id, card_id)
        return {**preset_updates.review(s, card), 'base_version': library.version(row.body), 'title': card['title']}

@app.post('/api/preset-updates/{kind}/{id}')
def apply_preset_update(kind: str, id: str, body: PresetUpdateIn, card_id: str | None = None):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        row, card = preset_update_target(s, kind, id, card_id)
        if library.version(row.body) != body.base_version:
            raise HTTPException(409, 'This card or its library changed. Review the update again.')
        source = card.get('preset_source') or {}
        guard = builtin_presets.read_guard() if source.get('preset_id', '').startswith('builtin:') else nullcontext()
        with guard:
            updated = preset_updates.apply(s, card, body.target_revision, body.selected, body.confirm_resets, body.preset_version)
            if kind == 'card':
                require_unlinked_card_operation(s, row.project_id)
                row.body = updated
                mark_project_edited(s, row.project_id)
                validate_linked_descendants(s, row.project_id)
                result = serialize(row)
            elif kind == 'saved':
                library.append(row, updated, row.body.get('connection_metadata'))
                result = library.detail(row)
            else:
                cards = [updated if item['id'] == card_id else deepcopy(item) for item in row.body['cards']]
                validate_graph(cards)
                revisions = template_revisions(row)
                revisions.append({'revision': revisions[-1]['revision'] + 1, 'cards': deepcopy(cards)})
                row.body = {**row.body, 'cards': cards, 'revisions': revisions}
                result = template_detail(row)
            # Keep the catalog lock until SQLite has committed the reviewed change.
            s.commit()
            return result

@app.get('/api/card-templates/{id}')
def get_card_template(id: str):
    with Session() as s:
        detail = template_detail(None if id == 'basic' else get(s, id, 'card_template'))
        return detail

@app.post('/api/card-templates/{id}/saved-cards', status_code=201)
def save_template_cards(id: str, body: TemplateSavedCardsIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        detail = template_detail(None if id == 'basic' else get(s, id, 'card_template'))
        revision = next((item for item in detail['revisions'] if item['revision'] == body.revision), None)
        if revision is None: raise HTTPException(404, 'Card set revision not found.')
        selected = set(body.card_ids)
        if len(selected) != len(body.card_ids) or not selected.issubset({card['id'] for card in revision['cards']}):
            raise ValueError('Selected cards must be unique and belong to this card set revision.')
        saved = [Record(kind='saved_card', body={'card': library.content(card), 'connection_metadata': None})
                 for card in revision['cards'] if card['id'] in selected]
        s.add_all(saved); s.flush()
        return [library.detail(card) for card in saved]

def materialize_template_saved_cards(s, cards, ids):
    selected = set(ids)
    if len(selected) != len(ids) or not selected.issubset({card['id'] for card in cards}):
        raise ValueError('Saved-card requests must identify unique draft cards.')
    for card in cards:
        if card['id'] in selected:
            saved = Record(kind='saved_card', body={'card': library.content(card), 'connection_metadata': None})
            s.add(saved)
            s.flush()
            card['saved_source'] = {'saved_card_id': saved.id, 'revision': 1}

def prepare_draft_character_cards(s, cards, ids):
    selected = set(ids)
    if len(selected) != len(ids) or not selected.issubset({card['id'] for card in cards}):
        raise ValueError('Character draft card IDs must be unique and belong to the draft.')
    sources = {row.id: row for row in records(s, 'saved_card')}
    for card in cards:
        if card['id'] not in selected: continue
        status = library.status(card, sources)
        if not card.get('saved_source') or not status or any(status.get(key) for key in ('missing', 'archived', 'outdated', 'overridden')):
            saved = Record(kind='saved_card', body={'card': library.content(card), 'connection_metadata': None})
            s.add(saved); s.flush()
            card['saved_source'] = {'saved_card_id': saved.id, 'revision': 1}

@app.post('/api/card-templates/drafts', status_code=201)
def create_card_template_draft(body: TemplateDraftIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        cards = [card.model_dump(exclude_none=False) for card in body.cards]
        validate_graph(cards)
        materialize_template_saved_cards(s, cards, body.create_saved_card_ids)
        prepare_draft_character_cards(s, cards, body.character_card_ids)
        validate_template_sources(s, cards)
        template = Record(kind='card_template', body={'name': body.name, 'cards': cards,
                                                       'revisions': [{'revision': 1, 'cards': deepcopy(cards)}]})
        s.add(template); s.flush()
        return template_detail(template)

@app.put('/api/card-templates/{id}')
def update_card_template(id: str, body: TemplateUpdateIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        template = editable_template(s, id)
        revisions = template_revisions(template)
        if body.base_revision is not None and body.base_revision != revisions[-1]['revision']:
            raise HTTPException(409, 'Card set has changed. Reload it before saving.')
        cards = [card.model_dump(exclude_none=False) for card in body.cards]
        originals = {card['id']: card for card in template.body['cards']}
        for card in cards:
            if card['id'] in originals:
                original = originals[card['id']]
                trusted = None
                source, old_source = card.get('saved_source'), original.get('saved_source')
                if source and old_source and source['saved_card_id'] == old_source['saved_card_id']:
                    trusted = library.revision(get(s, source['saved_card_id'], 'saved_card'), source['revision'])['card']
                if card.get('preset_source') is not None and card['preset_source'] != original.get('preset_source') and body.base_revision is None:
                    raise HTTPException(409, 'Reload the card set before changing its preset revision.')
                retain_preset_source(card, original, trusted)
        validate_graph(cards)
        materialize_template_saved_cards(s, cards, body.create_saved_card_ids)
        prepare_draft_character_cards(s, cards, body.character_card_ids)
        validate_template_sources(s, cards)
        revisions.append({'revision': revisions[-1]['revision'] + 1, 'cards': deepcopy(cards)})
        template.body = {**template.body, 'name': body.name, 'cards': cards, 'revisions': revisions}
        return template_detail(template)

@app.post('/api/card-templates/{id}/revisions/{revision}/restore')
def restore_card_template_revision(id: str, revision: int):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        template = editable_template(s, id)
        revisions = template_revisions(template)
        restored = next((item for item in revisions if item['revision'] == revision), None)
        if restored is None: raise HTTPException(404, 'Card set revision not found.')
        cards = deepcopy(restored['cards'])
        validate_graph(cards)
        revisions.append({'revision': revisions[-1]['revision'] + 1, 'cards': deepcopy(cards)})
        template.body = {**template.body, 'cards': cards, 'revisions': revisions}
        return template_detail(template)

@app.post('/api/card-templates', status_code=201)
def create_card_template(body: TemplateIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        require_unlinked_card_operation(s, body.project_id)
        cards = [serialize(c) for c in records(s, 'card', body.project_id)]
        if not cards: raise ValueError('Add at least one card before saving a card set.')
        validate_graph(cards)
        template_cards = [{'id': c.id, **card_data(c), **({'saved_source': deepcopy(c.body['saved_source'])} if c.body.get('saved_source') else {})} for c in records(s, 'card', body.project_id)]
        r = Record(kind='card_template', body={'name': body.name, 'cards': template_cards})
        s.add(r); s.flush()
        return {'id': r.id, 'name': body.name, 'builtin': False, 'card_count': len(template_cards), 'saved_card_changes': library.changed_count(template_cards, {r.id:r for r in records(s, 'saved_card')})}
@app.delete('/api/card-templates/{id}')
def delete_card_template(id: str):
    with Session.begin() as s: s.delete(editable_template(s, id))
    return {'ok': True}
@app.post('/api/projects/{id}/card-templates/{template_id}', status_code=201)
def apply_card_template(id: str, template_id: str, body: TemplateApplyIn | None = None):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        linked_view = None
        if linked_persistence._state(project) is not None:
            try:
                linked_view = linked_persistence.read(s, id)
                if body is None or body.expected_version != linked_view.version:
                    raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
            except linked_persistence.LinkedConflict as exc:
                raise HTTPException(409, str(exc)) from exc
        if template_id == 'basic':
            detail = template_detail(None)
        else:
            detail = template_detail(get(s, template_id, 'card_template'))
        revision = detail['revision'] if body is None else body.revision
        selected_revision = next((item for item in detail['revisions'] if item['revision'] == revision), None)
        if selected_revision is None: raise HTTPException(404, 'Card set revision not found.')
        all_cards = selected_revision['cards']
        selected = {card['id'] for card in all_cards} if body is None else set(body.card_ids)
        if body is not None and (len(selected) != len(body.card_ids) or not selected.issubset({card['id'] for card in all_cards})):
            raise ValueError('Selected cards must be unique and belong to this card set revision.')
        cards = [card for card in all_cards if card['id'] in selected]
        ids = {card['id']: uuid4().hex for card in cards}
        new_cards = []
        for card in cards:
            data = {**library.content(card), 'parent_id': card.get('parent_id')}
            if card.get('saved_source'): data['saved_source'] = deepcopy(card['saved_source'])
            if data['parent_id']: data['parent_id'] = ids.get(data['parent_id'])
            data['provenance'] = {'template_id': template_id, 'revision': revision}
            new_cards.append(Record(id=ids[card['id']], kind='card', project_id=id, body=data))
        existing = ([{'id': key, **value} for key, value in linked_view.resolved.cards.items()] if linked_view is not None
                    else [serialize(c) for c in records(s, 'card', id)])
        validate_graph(existing + [{'id': c.id, **c.body} for c in new_cards])
        if new_cards: mark_project_edited(s, id)
        s.add_all(new_cards); s.flush()
        validate_linked_descendants(s, id)
        return [serialize(c) for c in new_cards]
@app.post('/api/projects/{id}/assets', status_code=201)
async def upload(id: str, file: UploadFile = File(...), role: str = Form(...), expected_version: str | None = Form(None)):
    if role not in ['source','character','style','frame']: raise ValueError('Unknown image role')
    data = await file.read(20*1024*1024+1)
    if len(data)>20*1024*1024: raise ValueError('Image exceeds 20 MB')
    try:
        image = Image.open(io.BytesIO(data)); image.load(); image = ImageOps.exif_transpose(image).convert('RGBA')
    except Exception: raise ValueError('Upload a valid image.')
    if max(image.size)>8192: raise ValueError('Image dimensions exceed 8192 pixels')
    destination = None
    try:
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            project = get(s,id,'project'); existing = [a for a in records(s,'asset',id) if a.body['role']==role]
            if linked_persistence._state(project) is not None:
                try:
                    if not expected_version or linked_persistence.read(s, id).version != expected_version:
                        raise HTTPException(409, 'Linked character changed. Reload and try again.')
                except linked_persistence.LinkedConflict as exc:
                    raise HTTPException(409, str(exc)) from exc
            if role == 'character' and len(existing)>=3: raise ValueError('At most three character references are allowed')
            if role in ['source','style']:
                for a in existing: require_no_linked_dependents(s, id, a.id, 'reference')
                for a in existing: a.body = {**a.body, 'role': 'archived'}
            aid = uuid4().hex; path=aid+'.png'; destination = DATA/'assets'/path
            image.save(destination)
            mark_project_edited(s, id)
            r=Record(id=aid,kind='asset',project_id=id,body={'role':role,'path':path,'name':file.filename or role}); s.add(r); s.flush()
            try:
                if linked_persistence._state(project) is not None:
                    linked_persistence.read(s, id)
                for child in linked_persistence.descendants(s, id):
                    linked_persistence.read(s, child)
            except linked_persistence.LinkedConflict as exc:
                raise HTTPException(409, str(exc)) from exc
            result = serialize(r)
        return result
    except Exception:
        if destination is not None:
            destination.unlink(missing_ok=True)
        raise
@app.delete('/api/assets/{id}/reference')
def detach(id: str):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        a=get(s,id,'asset')
        if linked_persistence._state(get(s, a.project_id, 'project')) is not None:
            raise HTTPException(409, 'Use the linked reference endpoint for this character.')
        if a.body.get('role') in linked_persistence.REFERENCE_ROLES:
            require_no_linked_dependents(s, a.project_id, a.id, 'reference')
        if a.body['role'] != 'archived': mark_project_edited(s, a.project_id)
        a.body={**a.body,'role':'archived'}
    return {'ok': True}

@app.post('/api/projects/{id}/linked-references/{asset_id}/remove')
def remove_linked_local_reference(id: str, asset_id: str, body: LinkedDetachIn):
    try:
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            project = get(s, id, 'project')
            if linked_persistence._state(project) is None:
                raise linked_persistence.LinkedConflict('Character is not linked.')
            if linked_persistence.read(s, id).version != body.expected_version:
                raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
            asset = s.get(Record, asset_id)
            if asset is None or asset.kind != 'asset' or asset.project_id != id or asset.body.get('role') not in linked_persistence.REFERENCE_ROLES:
                raise linked_persistence.LinkedConflict('Hide inherited references instead of removing them.')
            require_no_linked_dependents(s, id, asset_id, 'reference')
            asset.body = {**asset.body, 'role': 'archived'}
            s.flush()
            linked_persistence.read(s, id)
            mark_project_edited(s, id)
            return {'version': linked_persistence.read(s, id).version}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc
@app.get('/api/assets/{id}/file')
def asset_file(id: str, download: bool = False):
    with Session() as s:
        a = get(s,id,'asset')
        if a.body['role'] == 'deleted': raise HTTPException(404, 'asset not found')
        return FileResponse(DATA/'assets'/a.body['path'], filename=(safe(a.body['name'])+Path(a.body['path']).suffix) if download else None)
@app.post('/api/assets/{id}/export')
def export_asset(id: str, body: Any = Body(...)):
    try:
        options = ExportSettings.model_validate(body)
    except ValidationError:
        raise HTTPException(400, 'Invalid export settings. Use a supported format, positive integer bounds up to 8192, quality 1–100, a boolean lossless value, and a #RRGGBB background; no extra fields.')
    with Session() as s:
        asset = get(s, id, 'asset')
        if asset.body['role'] == 'deleted': raise HTTPException(404, 'asset not found')
        path = DATA / 'assets' / asset.body['path']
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
    return Response(result.data, media_type=result.media_type, headers={
        'Content-Disposition': disposition, 'Cache-Control': 'no-store',
    })
@app.delete('/api/assets/{id}')
def delete_output(id: str):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        asset = get(s, id, 'asset')
        if asset.body.get('role') not in ('source', 'output', 'finished'):
            raise ValueError('Only gallery images can be deleted here.')
        delete_gallery_assets(s, asset.project_id, [asset])
        for folder in scoped_folders(s, 'gallery_folder', asset.project_id):
            if id in folder.body.get('item_ids', []):
                folder.body = {**folder.body, 'item_ids': [item_id for item_id in folder.body['item_ids'] if item_id != id]}
    try:
        cleanup_deleted_folder_assets()
    except Exception:
        logging.getLogger(__name__).exception('Could not clean up deleted gallery image')
    return {'ok': True}

def selected_gallery_assets(s, project_id, ids):
    get(s, project_id, 'project')
    assets = {asset.id: asset for asset in records(s, 'asset', project_id)}
    if any(asset_id not in assets or assets[asset_id].body.get('role') not in ('source', 'output', 'finished') for asset_id in ids):
        raise HTTPException(409, 'An image is no longer available in this gallery. Review your choices again.')
    return [assets[asset_id] for asset_id in ids]

def gallery_folder_membership_version(folders):
    value = sorted(
        ({'id': folder.id, 'name': folder.body.get('name'), 'item_ids': list(folder.body.get('item_ids', []))}
         for folder in folders), key=lambda folder: folder['id'],
    )
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()

def reviewed_gallery_delete_context(s, project_id, asset_ids, folder_review):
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
        folder = folder_by_id(s, 'gallery_folder', project_id, folder_review.folder_id)
        folders = scoped_folders(s, 'gallery_folder', project_id)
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

def preview_gallery_delete(s, project_id, asset_ids, folder_review):
    _, view, selected, folder_version = reviewed_gallery_delete_context(s, project_id, asset_ids, folder_review)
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
                {'id': child, 'name': get(s, child, 'project').body['name'],
                 'visible': asset.id in views[child].resolved.references,
                 'descendants': [get(s, owner, 'project').body['name']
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

@app.post('/api/projects/{id}/assets/batch-delete/preview')
def preview_selected_gallery_delete(id: str, body: GalleryDeletePreviewIn):
    try:
        with Session() as s:
            s.connection().exec_driver_sql('BEGIN')
            return preview_gallery_delete(s, id, body.asset_ids, body.folder_review)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

def validate_reference_asset_deletion(s, project_id, items, deleting_ids):
    deleting = set(deleting_ids)
    all_assets = records(s, 'asset')
    all_runs = records(s, 'run')
    runs = records(s, 'run', project_id)
    asset_dir = DATA / 'assets'
    for item in items:
        if item.project_id != project_id:
            continue
        path = item.body.get('path')
        if not isinstance(path, str) or not path or (asset_dir / path).resolve().parent != asset_dir.resolve():
            raise ValueError('Invalid reference path.')
        if any(any(ref.get('id') == item.id or ref.get('path') == path
                   for ref in run.body.get('snapshot', {}).get('references', [])) for run in all_runs):
            raise ValueError('This image is used by a saved generation and cannot be deleted.')
        if any(run.body.get('selected') == item.id and any(
            child.body.get('parent_run_id') == run.id
            and (child.body.get('status') in ACTIVE or child.body.get('worker_in_flight'))
            for child in runs
        ) for run in runs):
            raise ValueError('This image is needed by a pending dependent generation.')
        if any(other.id not in deleting and other.body.get('role') != 'deleted' and other.body.get('path') == path
               for other in all_assets):
            raise ValueError('This image file is used by another asset and cannot be deleted.')

@app.post('/api/projects/{id}/assets/batch-delete/apply')
def apply_selected_gallery_delete(id: str, body: GalleryDeleteApplyIn):
    if not body.confirmed:
        raise HTTPException(400, 'Confirm the reviewed image deletion first.')
    created_files = []
    cleanup_needed = False
    try:
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            _, view, items, _ = reviewed_gallery_delete_context(s, id, body.asset_ids, body.folder_review)
            if body.folder_review is not None and not body.folder_review.expected_version:
                raise linked_persistence.LinkedConflict('Folder memberships changed. Review your choices again.')
            child_ids = linked_persistence.descendants(s, id)
            owners = [id, *child_ids]
            views = {owner: view if owner == id else linked_persistence.read(s, owner) for owner in owners}
            if set(body.expected_versions) != set(owners) or any(
                views[owner].version != body.expected_versions[owner] for owner in owners
            ):
                raise linked_persistence.LinkedConflict('Linked dependencies changed. Review them again.')
            references = [item for item in items if item.body.get('role') == 'source']
            reference_ids = {item.id for item in references}
            if set(body.choices) != reference_ids:
                raise linked_persistence.LinkedConflict('Linked dependencies changed. Review them again.')
            other_items = [item for item in items if item.id not in reference_ids]
            validate_reference_asset_deletion(s, id, references, body.asset_ids)
            delete_gallery_assets(s, id, other_items, additional_deleting=body.asset_ids)
            if references:
                linked_lifecycle.preserve_and_remove_references(
                    [item.id for item in references], body.expected_versions, body.choices,
                    session_factory=Session, data_dir=DATA, target_project_id=id, session=s,
                    created_files=created_files,
                )
                for item in references:
                    if item.project_id == id:
                        item.body = {**item.body, 'role': 'deleted', 'folder_cleanup_pending': True}
                        for preview in records(s, 'card_preview', id):
                            if preview.body.get('asset_id') == item.id:
                                s.delete(preview)
                mark_project_edited(s, id)
            deleting = set(body.asset_ids)
            for folder in scoped_folders(s, 'gallery_folder', id):
                folder.body = {**folder.body, 'item_ids': [item_id for item_id in folder.body.get('item_ids', []) if item_id not in deleting]}
            if body.folder_review is not None:
                s.delete(folder_by_id(s, 'gallery_folder', id, body.folder_review.folder_id))
            cleanup_needed = bool(other_items or any(item.project_id == id for item in references))
    except linked_persistence.LinkedConflict as exc:
        for path in created_files:
            path.unlink(missing_ok=True)
        raise HTTPException(409, str(exc)) from exc
    except Exception:
        for path in created_files:
            path.unlink(missing_ok=True)
        raise
    if cleanup_needed:
        try:
            cleanup_deleted_folder_assets()
        except Exception:
            logging.getLogger(__name__).exception('Could not clean up deleted gallery images')
    return {'ok': True}

@app.post('/api/projects/{id}/assets/batch-delete')
def delete_selected_gallery_assets(id: str, body: GalleryBatchIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        items = selected_gallery_assets(s, id, body.asset_ids)
        delete_gallery_assets(s, id, items)
        deleting = set(body.asset_ids)
        for folder in scoped_folders(s, 'gallery_folder', id):
            folder.body = {**folder.body, 'item_ids': [item_id for item_id in folder.body.get('item_ids', []) if item_id not in deleting]}
    try:
        cleanup_deleted_folder_assets()
    except Exception:
        logging.getLogger(__name__).exception('Could not clean up deleted gallery images')
    return {'ok': True}

@app.post('/api/projects/{id}/assets/batch-export')
def export_selected_gallery_assets(id: str, body: GalleryExportIn):
    archive_file = tempfile.TemporaryFile(mode='w+b')
    try:
        with Session() as s:
            project = get(s, id, 'project')
            items = selected_gallery_assets(s, id, body.asset_ids)
            with zipfile.ZipFile(archive_file, 'w', zipfile.ZIP_DEFLATED) as archive:
                for index, asset in enumerate(items, 1):
                    name = safe(Path(asset.body.get('name', 'asset').replace('\\', '/')).stem).strip(' .') or 'asset'
                    path = DATA / 'assets' / asset.body['path']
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

    return StreamingResponse(stream_archive(), media_type='application/zip', headers={'Content-Disposition': disposition, 'Cache-Control': 'no-store'})
@app.post('/api/projects/{id}/history/{action}')
def history_visibility(id: str, action: Literal['clear', 'restore'], body: HistoryVisibilityIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        get(s, id, 'project')
        runs = {run.id: run for run in records(s, 'run', id)}
        requested = set(body.run_ids)
        if not requested.issubset(runs):
            raise HTTPException(404, 'Run not found in project')
        rows = records(s, 'history_visibility', id)
        row = rows[0] if rows else Record(kind='history_visibility', project_id=id, body={})
        cleared = set(row.body.get('run_ids', []))
        if action == 'clear':
            cleared.update(run_id for run_id in requested if runs[run_id].body.get('status') in
                           {'completed', 'failed', 'cancelled', 'interrupted'})
        else:
            cleared.difference_update(requested)
        row.body = {'run_ids': sorted(cleared)}
        if not rows: s.add(row)
    return {'cleared_run_ids': sorted(cleared)}

@app.post('/api/projects/{id}/runs', status_code=201)
def run(id: str, body: RunIn):
    with Session() as s: return submit(s,id,body.card_ids,body.pipeline,body.missing_only)
@app.get('/api/runs/{id}/preview')
def preview(id: str):
    with Session() as s:
        r=get(s,id,'run')
        if not r.body.get('preview'): raise HTTPException(404, 'No preview available')
        return FileResponse(DATA/'assets'/r.body['preview'], headers={'Cache-Control': 'no-store'})
@app.post('/api/runs/{id}/cancel')
def cancel(id: str):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r=get(s,id,'run')
        if r.body['status'] not in ['queued','waiting','blocked','running']: raise ValueError('Run is no longer active')
        r.body={**r.body,'status':'cancelled','message':'Cancelled locally; active remote work may continue.'}
    return {'ok':True}
@app.post('/api/runs/{id}/retry')
def retry(id: str):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r=get(s,id,'run')
        if r.body['status'] not in ['failed','cancelled','interrupted']: raise ValueError('Only failed, cancelled, or interrupted runs can be retried')
        if r.body.get('worker_in_flight'): raise ValueError('Wait for the local worker to finish cancelling this run.')
        if r.body.get('parent_run_id'):
            parent = get(s, r.body['parent_run_id'], 'run')
            if parent.body.get('status') == 'completed' and not parent.body.get('selected') and not parent.body.get('outputs'):
                raise HTTPException(409, 'The parent generation has no remaining results. Create a new pipeline to continue.')
        r.body={**r.body,'status':'waiting' if r.body.get('parent_run_id') else 'queued','message':'Retry queued'}
    return {'ok':True}
@app.post('/api/runs/{id}/select/{asset_id}')
def select(id: str, asset_id: str):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r=get(s,id,'run')
        if asset_id not in r.body['outputs']: raise ValueError('Image is not an output of this run')
        if r.body.get('selected') and r.body['selected'] != asset_id:
            if any(x.body.get('parent_run_id')==id and x.body['status'] not in ['waiting','blocked'] for x in records(s,'run',r.project_id)):
                raise ValueError('Dependent runs already started. Create a new pipeline to use a different selection.')
        if r.body.get('selected') != asset_id: mark_project_edited(s, r.project_id)
        r.body={**r.body,'selected':asset_id,'message':'Result selected'}
    return {'ok':True}
@app.post('/api/runs/{id}/revise', status_code=201)
def revise(id: str, body: RevisionIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        original=get(s,id,'run')
        if body.asset_id not in original.body['outputs']: raise ValueError('Choose an output of this run')
        snap=deepcopy(original.body['snapshot']); a=get(s,body.asset_id,'asset')
        if a.body['role'] != 'output' or not (DATA / 'assets' / a.body['path']).is_file():
            raise ValueError('This image is no longer available.')
        source = {'id':a.id,'role':'source','path':a.body['path']}
        snap['references']=[source] if body.request_only else [source] + [r for r in snap['references'] if r['role']!='source']
        snap['feedback']=body.feedback
        snap['prompt']=body.feedback if body.request_only else assemble(snap['instructions'],snap['project']['instructions'],snap['card']['prompt'],body.feedback)
        providers.validate(snap)
        main = s.get(Record, 'card-preview-' + original.body['card_id'])
        if main: s.delete(main)
        cleared = s.get(Record, 'cleared-preview-' + original.body['card_id'])
        if cleared:
            cleared.body = {**cleared.body, 'output_ids': [output for output in cleared.body['output_ids'] if output != a.id]}
        r=Record(kind='run',project_id=original.project_id,body={**original.body,'snapshot':snap,'status':'queued','message':'Revision queued','parent_run_id':None,'outputs':[],'selected':None,'preview':None,'revision_of':id,'source_asset_id':a.id,'worker_in_flight':False})
        s.add(r); s.flush(); return serialize(r)
@app.get('/api/events/{project_id}')
async def events(project_id: str, request: Request):
    with Session() as s:
        get(s, project_id, 'project')
    async def stream():
        previous=''
        while not await request.is_disconnected():
            with Session() as s:
                try: get(s,project_id,'project')
                except HTTPException:
                    yield 'data: []\n\n'
                    return
                payload=json.dumps([serialize(r) for r in records(s,'run',project_id)])
                revision=(payload, json.dumps([serialize(r) for r in records(s,'history_visibility',project_id)]))
            if revision != previous: yield f'data: {payload}\n\n'; previous=revision
            else: yield ': heartbeat\n\n'
            await asyncio.sleep(1)
    return StreamingResponse(stream(), media_type='text/event-stream',headers={'Cache-Control':'no-cache','X-Accel-Buffering':'no'})
@app.get('/api/workflows')
def workflows():
    with Session() as s: return [serialize(w) for w in records(s,'workflow')]
@app.post('/api/workflows', status_code=201)
def workflow(body: WorkflowIn):
    for node in body.graph.values():
        if not isinstance(node,dict) or 'class_type' not in node or 'inputs' not in node: raise ValueError('Import API-format workflow JSON, not editor-format JSON.')
    for key,target in body.mappings.items():
        if key not in ['prompt','source','character1','character2','character3','style'] and not key.startswith('param:'): raise ValueError('Unknown mapping role')
        if not isinstance(target,list) or len(target)!=2 or target[0] not in body.graph or target[1] not in body.graph[target[0]]['inputs']: raise ValueError('Invalid mapping target')
    if 'prompt' not in body.mappings: raise ValueError('Map a prompt input')
    if any(node not in body.graph for node in body.outputs): raise ValueError('Unknown output node')
    with Session.begin() as s:
        r=Record(kind='workflow',body=body.model_dump());s.add(r);s.flush();return serialize(r)
@app.post('/api/workflows/{id}/validate')
def validate_workflow(id: str):
    with Session() as s:
        wf=serialize(get(s,id,'workflow')); url=settings(s)['comfyui_url']
    try: return {'issues':providers.inspect_workflow(url,wf)}
    except Exception: raise HTTPException(502,'Could not reach ComfyUI. Check URL and server availability.')

def safe(name): return re.sub(r'[^\w .-]','_',name)[:100] or 'asset'

def export_asset_run_id(asset: Record | None, runs: dict, assets_by_id: dict[str, Record]) -> str | None:
    seen = set()
    while asset and asset.id not in seen:
        seen.add(asset.id)
        run_id = asset.body.get('run_id')
        if run_id in runs: return run_id
        asset = assets_by_id.get(asset.body.get('source_id'))
    return None

def export_asset_card_id(asset: Record | None, runs: dict[str, str], assets_by_id: dict[str, Record]) -> str | None:
    return runs.get(export_asset_run_id(asset, runs, assets_by_id))

def project_export_labels(cards, assets, runs, previews, cleared):
    runs_by_id = {run.id: run for run in runs}
    series_by_card, series, versions, counts, latest = {}, {}, {}, {}, {}
    assets_by_id = {asset.id: asset for asset in assets}
    exportable_runs = {export_asset_run_id(asset, runs_by_id, assets_by_id) for asset in assets if asset.body.get('role') in ('output', 'finished')}
    for run in runs:
        card_id = run.body['card_id']
        groups = series_by_card.setdefault(card_id, {})
        key = run.body.get('series_id') or 'original'
        if key not in groups: groups[key] = len(groups) + 1
        series[run.id] = groups[key]
    for asset in assets:
        run = runs_by_id.get(asset.body.get('run_id'))
        if not run: continue
        card_id = run.body['card_id']
        if asset.body.get('role') in ('output', 'archived', 'deleted') and run.id not in versions:
            key = (card_id, run.body.get('series_id') or 'original')
            counts[key] = counts.get(key, 0) + 1
            versions[run.id] = counts[key]
        if asset.body.get('role') in ('output', 'archived', 'deleted') and run.id in exportable_runs: latest[card_id] = run.id
    shown = {}
    for card in cards:
        recent = [run for run in reversed(runs) if run.body['card_id'] == card.id]
        available = {asset_id for run in recent for asset_id in run.body.get('outputs', [])}
        hidden = set(cleared.get(card.id, []))
        main = previews.get(card.id)
        if main in available:
            shown[card.id] = main
            continue
        if not recent: continue
        source = recent[0].body.get('source_asset_id')
        if source and not recent[0].body.get('outputs', []) and source in available and source not in hidden:
            shown[card.id] = source
            continue
        active = [run for run in recent if run.body.get('series_id') == recent[0].body.get('series_id')]
        active_outputs = {asset_id for run in active for asset_id in run.body.get('outputs', [])}
        newest = next((asset for asset in reversed(assets) if asset.body.get('role') == 'output' and asset.id in active_outputs and asset.id not in hidden), None)
        if newest:
            run = runs_by_id.get(newest.body.get('run_id'))
            if run in active:
                shown[card.id] = next((asset_id for asset_id in run.body.get('outputs', []) if asset_id not in hidden), None)
        else:
            shown[card.id] = next((asset_id for run in active for asset_id in run.body.get('outputs', []) if asset_id not in hidden), None)
    labels = {}
    for asset in assets:
        run_id = export_asset_run_id(asset, runs_by_id, assets_by_id)
        if run_id not in versions: continue
        run = runs_by_id[run_id]
        card_id = run.body['card_id']
        label = f"-S{series[run.id]}-v{versions[run.id]}"
        if latest.get(card_id) == run.id: label += '-latest'
        if shown.get(card_id) == asset.id: label += '-shown'
        labels[asset.id] = label
    return labels

def export_labels_for_project(s, project_id, cards, assets, runs):
    previews = {row.body['card_id']: row.body['asset_id'] for row in records(s, 'card_preview', project_id)}
    cleared = {row.body['card_id']: row.body['output_ids'] for row in records(s, 'cleared_preview', project_id)}
    return project_export_labels(cards, assets, runs, previews, cleared)

def project_export_disposition(name: str, card_count: int) -> str:
    character = safe(name).strip(' .') or 'character'
    timestamp = datetime.now(timezone.utc).strftime('%Y-%m-%d_%H-%M-%SZ')
    label = 'card' if card_count == 1 else 'cards'
    filename = f'{character}_{timestamp}_{card_count}-{label}.zip'
    return f"attachment; filename*=UTF-8''{quote(filename, safe='')}"

def project_export_cards(s, project):
    if linked_persistence._state(project) is None:
        return records(s, 'card', project.id)
    from types import SimpleNamespace
    try:
        projected, _ = linked_persistence.project_cards(s, project.id, linked_persistence.read(s, project.id))
        return [SimpleNamespace(id=card_id, body=body) for card_id, body in projected.resolved.cards.items()]
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc

@app.get('/api/projects/{id}/export')
def export(id: str):
    with Session() as s:
        p=get(s,id,'project'); buf=io.BytesIO()
        assets = records(s, 'asset', id)
        assets_by_id = {asset.id: asset for asset in assets}
        run_records = records(s, 'run', id)
        runs = {run.id: run.body['card_id'] for run in run_records}
        labels = export_labels_for_project(s, id, project_export_cards(s, p), assets, run_records)
        exported_cards = set()
        with zipfile.ZipFile(buf,'w',zipfile.ZIP_DEFLATED) as z:
            for a in assets:
                if a.body['role'] not in ['output','finished']: continue
                z.write(DATA/'assets'/a.body['path'], f"{safe(p.body['name'])}/{a.body['role']}/{safe(a.body['name'])}-{a.id[:8]}{labels.get(a.id, '')}{Path(a.body['path']).suffix}")
                card_id = export_asset_card_id(a, runs, assets_by_id)
                if card_id: exported_cards.add(card_id)
        buf.seek(0)
        disposition = project_export_disposition(p.body['name'], len(exported_cards))
    return StreamingResponse(buf,media_type='application/zip',headers={'Content-Disposition':disposition})
@app.post('/api/projects/{id}/export')
def export_with_options(id: str, body: ProjectExportIn):
    with Session() as s:
        p = get(s, id, 'project')
        cards = project_export_cards(s, p)
        card_ids = {card.id for card in cards}
        excluded_card_ids = set(body.excluded_card_ids)
        if not excluded_card_ids <= card_ids:
            raise ValueError('Excluded cards must belong to this character.')
        option_card_ids = set(body.card_options)
        if not option_card_ids <= card_ids or option_card_ids | excluded_card_ids != card_ids:
            raise ValueError('Export settings must be provided for every included card in this character.')
        run_records = records(s, 'run', id)
        runs = {run.id: run.body['card_id'] for run in run_records}
        assets = records(s, 'asset', id)
        assets_by_id = {asset.id: asset for asset in assets}
        labels = export_labels_for_project(s, id, cards, assets, run_records)
        included_asset_ids = set(body.included_asset_ids) if body.included_asset_ids is not None else None
        selectable_ids = {asset.id for asset in assets if asset.body.get('role') in ('output', 'finished') and export_asset_card_id(asset, runs, assets_by_id) in card_ids}
        if included_asset_ids is not None and not included_asset_ids <= selectable_ids:
            unavailable = sorted(included_asset_ids - selectable_ids)[0]
            raise ValueError(f'Selected image {safe(unavailable)} is unavailable or does not belong to a card in this character.')

        exported_cards = set()
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
            for asset in assets:
                role = asset.body.get('role')
                if role not in ['output', 'finished']: continue
                card_id = export_asset_card_id(asset, runs, assets_by_id)
                if card_id in excluded_card_ids: continue
                if card_id not in card_ids and not body.include_unassigned: continue
                if card_id in card_ids and included_asset_ids is not None and asset.id not in included_asset_ids: continue
                path = DATA / 'assets' / asset.body['path']
                options = body.card_options.get(card_id)
                archive_dir = f"{safe(p.body['name'])}/{role}"
                try:
                    if options:
                        with path.open('rb') as source:
                            result = export_image(source, options)
                        stem = safe(Path(asset.body.get('name', 'asset').replace('\\', '/')).stem).strip(' .') or 'asset'
                        filename = f'{stem}-{asset.id[:8]}{labels.get(asset.id, "")}-export-{result.width}x{result.height}.{result.extension}'
                        z.writestr(f'{archive_dir}/{filename}', result.data)
                    else:
                        z.write(path, f"{archive_dir}/{safe(asset.body['name'])}-{asset.id[:8]}{labels.get(asset.id, '')}{Path(path).suffix}")
                except FileNotFoundError:
                    raise HTTPException(404, f"Could not export {safe(asset.body.get('name', 'asset'))} ({asset.id}): image file not found.")
                except ImageExportBusy as exc:
                    raise HTTPException(503, f"Could not export {safe(asset.body.get('name', 'asset'))} ({asset.id}): {exc}")
                except ImageExportError as exc:
                    raise HTTPException(400, f"Could not export {safe(asset.body.get('name', 'asset'))} ({asset.id}): {exc}")
                except OSError:
                    raise HTTPException(400, f"Could not read {safe(asset.body.get('name', 'asset'))} ({asset.id}).")
                if card_id: exported_cards.add(card_id)
        buf.seek(0)
        disposition = project_export_disposition(p.body['name'], len(exported_cards))
    return StreamingResponse(buf, media_type='application/zip', headers={'Content-Disposition':disposition})
@app.post('/api/assets/{id}/finish', status_code=201)
def finish(id: str, body: FinishIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        a=get(s,id,'asset'); im=Image.open(DATA/'assets'/a.body['path']).convert('RGBA')
        side=min(im.size)/body.zoom; left=(im.width-side)*body.x; top=(im.height-side)*body.y
        im=im.crop((int(left),int(top),int(left+side),int(top+side))).resize((body.size,body.size),Image.Resampling.LANCZOS)
        if body.circular:
            mask=Image.new('L',im.size); ImageDraw.Draw(mask).ellipse((0,0,body.size-1,body.size-1),fill=255)
            from PIL import ImageChops
            im.putalpha(ImageChops.multiply(im.getchannel('A'),mask))
        if body.frame_width:
            try: color=ImageColor.getrgb(body.frame_color)
            except ValueError: raise ValueError('Invalid frame color')
            draw=ImageDraw.Draw(im); w=min(body.frame_width,body.size//4)
            if body.circular: draw.ellipse((w//2,w//2,body.size-1-w//2,body.size-1-w//2),outline=color,width=w)
            else: draw.rectangle((0,0,body.size-1,body.size-1),outline=color,width=w)
        if body.frame_id:
            frame=get(s,body.frame_id,'asset')
            allowed = frame.project_id == a.project_id
            if not allowed:
                try:
                    project = get(s, a.project_id, 'project')
                    if linked_persistence._state(project) is not None:
                        allowed = body.frame_id in linked_persistence.read(s, a.project_id).resolved.references
                except linked_persistence.LinkedConflict as exc:
                    raise HTTPException(409, str(exc)) from exc
            if not allowed or frame.body['role']!='frame': raise ValueError('Choose a frame from this project')
            im=Image.alpha_composite(im,Image.open(DATA/'assets'/frame.body['path']).convert('RGBA').resize(im.size))
        aid=uuid4().hex; path=aid+'.'+body.format; im.save(DATA/'assets'/path)
        mark_project_edited(s, a.project_id)
        r=Record(id=aid,kind='asset',project_id=a.project_id,body={'role':'finished','path':path,'name':a.body['name']+' token','source_id':id,'finish':body.model_dump(),'image_tag_ids':list(a.body.get('image_tag_ids', []))}); s.add(r);s.flush();return serialize(r)

# Image tags have stable IDs, so renames do not rewrite each asset.
class ImageTagNameIn(Strict):
    name: str = Field(min_length=1, max_length=40)

    @field_validator('name')
    @classmethod
    def normalize(cls, value):
        value = value.strip().lower()
        if not value or len(value) > 40: raise ValueError('Tag must contain 1 to 40 characters.')
        return value

class ImageTagRenameIn(ImageTagNameIn):
    merge: bool = False

class ImageTagBatchIn(Strict):
    asset_ids: list[str] = Field(min_length=1)
    tag_id: str
    action: Literal['add', 'remove']

IMAGE_TAG_ROLES = ('source', 'output', 'finished')

def image_tag_assets(s):
    return [asset for asset in records(s, 'asset') if asset.body.get('role') in IMAGE_TAG_ROLES]

@app.get('/api/image-tags')
def list_image_tags():
    with Session() as s:
        assets = image_tag_assets(s)
        return [{**serialize(tag), 'count': sum(tag.id in asset.body.get('image_tag_ids', []) for asset in assets)} for tag in records(s, 'image_tag')]

@app.post('/api/image-tags', status_code=201)
def create_image_tag(body: ImageTagNameIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        if any(tag.body['name'].casefold() == body.name.casefold() for tag in records(s, 'image_tag')): raise HTTPException(409, 'Tag already exists.')
        tag = Record(kind='image_tag', body={'name': body.name}); s.add(tag); s.flush()
        return {**serialize(tag), 'count': 0}

@app.patch('/api/image-tags/{id}')
def rename_image_tag(id: str, body: ImageTagRenameIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        tag = get(s, id, 'image_tag')
        target = next((other for other in records(s, 'image_tag') if other.id != id and other.body['name'].casefold() == body.name.casefold()), None)
        if target and not body.merge: raise HTTPException(409, 'Tag already exists; confirm merge.')
        if target:
            for asset in records(s, 'asset'):
                ids = asset.body.get('image_tag_ids', [])
                if id in ids: asset.body = {**asset.body, 'image_tag_ids': list(dict.fromkeys(target.id if item == id else item for item in ids))}
            s.delete(tag)
            return serialize(target)
        tag.body = {**tag.body, 'name': body.name}
        return serialize(tag)

@app.delete('/api/image-tags/{id}')
def delete_image_tag(id: str):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        tag = get(s, id, 'image_tag')
        for asset in records(s, 'asset'):
            ids = asset.body.get('image_tag_ids', [])
            if id in ids: asset.body = {**asset.body, 'image_tag_ids': [item for item in ids if item != id]}
        s.delete(tag)
    return {'ok': True}

@app.post('/api/image-tags/batch')
def batch_image_tags(body: ImageTagBatchIn):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        get(s, body.tag_id, 'image_tag')
        assets = [s.get(Record, asset_id) for asset_id in dict.fromkeys(body.asset_ids)]
        if any(not asset or asset.kind != 'asset' for asset in assets): raise HTTPException(404, 'asset not found')
        if any(asset.body.get('role') not in IMAGE_TAG_ROLES for asset in assets): raise ValueError('Choose images from a gallery.')
        changed_projects = set()
        for asset in assets:
            ids = asset.body.get('image_tag_ids', [])
            updated = list(dict.fromkeys([*ids, body.tag_id])) if body.action == 'add' else [item for item in ids if item != body.tag_id]
            if updated != ids:
                asset.body = {**asset.body, 'image_tag_ids': updated}
                changed_projects.add(asset.project_id)
        for project_id in changed_projects:
            project = s.get(Record, project_id)
            if project and project.kind == 'project':
                project.body = {**project.body, 'last_edited_at': datetime.now(timezone.utc).isoformat()}
    return {'ok': True}

@app.get('/api/image-tags/assets/{id}/file')
def image_tag_asset_file(id: str):
    with Session() as s:
        asset = s.get(Record, id)
        if not asset or asset.kind != 'asset' or asset.body.get('role') not in IMAGE_TAG_ROLES:
            raise HTTPException(404, 'asset not found')
        project = s.get(Record, asset.project_id)
        if not project or project.kind != 'project': raise HTTPException(404, 'asset not found')
        return FileResponse(DATA / 'assets' / asset.body['path'])

@app.get('/api/image-tags/assets')
def all_tagged_assets(include_trashed: bool = False):
    with Session() as s:
        projects = {p.id: p for p in records(s, 'project')}
        return [{**serialize(a), 'project_id': a.project_id, 'project_name': projects[a.project_id].body['name'], 'trashed': bool(projects[a.project_id].body.get('trashed_at'))}
                for a in image_tag_assets(s) if a.project_id in projects and (include_trashed or not projects[a.project_id].body.get('trashed_at'))]

DIST=ROOT/'frontend'/'dist'
if DIST.is_dir():
    app.mount('/',StaticFiles(directory=DIST,html=True),name='frontend')
