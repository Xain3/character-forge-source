from contextlib import asynccontextmanager
from datetime import datetime
from fastapi import FastAPI, Request
from fastapi.staticfiles import StaticFiles
from .db import Session, DATA, ROOT
from .service import mark_project_edited
from .config import developer_mode_enabled, load_config
from .routes import image_tags as image_tag_routes, workflows as workflow_routes, runs as run_routes, studio_settings as settings_routes, developer_samples as developer_routes
from .routes import project_export as project_export_routes, projects as project_routes, finish as finish_routes, folders as folder_routes, cards as card_routes, saved_library as saved_routes, templates as template_routes, primitive_presets as preset_routes, assets as asset_routes, events as event_routes
from types import SimpleNamespace
from .services import projects as project_service, preset_sources, folder_support, card_support, template_support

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


def validate_preset_source(s, source, *, allow_archived=False):
    return preset_sources.validate_preset_source(s, source, allow_archived=allow_archived)

def retain_preset_source(data, original, trusted=None):
    return preset_sources.retain_preset_source(data, original, trusted)
def folder_scope(s, scope):
    return folder_support.folder_scope(s, scope)

def scoped_folders(s, kind, project_id):
    return folder_support.scoped_folders(s, kind, project_id)

def folder_by_id(s, kind, project_id, folder_id):
    return folder_support.folder_by_id(s, kind, project_id, folder_id)

def folder_name_available(s, kind, project_id, name, except_id=None):
    return folder_support.folder_name_available(scoped_folders, s, kind, project_id, name, except_id)


def delete_gallery_assets(s, project_id, items):
    return folder_support.delete_gallery_assets(mark_project_edited, s, project_id, items)


def cleanup_deleted_folder_assets():
    return folder_support.cleanup_deleted_folder_assets(DATA, Session)

def cleanup_incomplete_project_copies():
    return project_service.cleanup_incomplete_project_copies(DATA, Session)


def archive_card(s, card):
    return card_support.archive_card(s, card)


def selected_cards(s, project_id, ids):
    return card_support.selected_cards(s, project_id, ids)


def card_data(card):
    return card_support.card_data(card)

def save_card_record(s, project, card, include_connection, title=None):
    return card_support.save_card_record(mark_project_edited, card_data, s, project, card, include_connection, title)


def saved_draft_card(s, body):
    return card_support.saved_draft_card(s, body)


def saved_connection(s, body, card):
    return card_support.saved_connection(s, body, card)


def link_saved_draft(s, card, body, saved, number, trusted=None):
    return card_support.link_saved_draft(mark_project_edited, retain_preset_source, s, card, body, saved, number, trusted)


def basic_template_cards():
    return template_support.basic_template_cards(Session)

def normalized_template_cards(cards):
    return template_support.normalized_template_cards(cards)


def validate_template_sources(s, cards):
    return template_support.validate_template_sources(validate_preset_source, s, cards)


def template_revisions(template):
    return template_support.template_revisions(normalized_template_cards, template)

def template_detail(template):
    return template_support.template_detail(basic_template_cards, normalized_template_cards, template_revisions, template)

def editable_template(s, id):
    return template_support.editable_template(s, id)

def preset_update_target(s, kind, id, card_id):
    return template_support.preset_update_target(editable_template, s, kind, id, card_id)


def materialize_template_saved_cards(s, cards, ids):
    return template_support.materialize_template_saved_cards(s, cards, ids)

def prepare_draft_character_cards(s, cards, ids):
    return template_support.prepare_draft_character_cards(s, cards, ids)


def selected_gallery_assets(s, project_id, ids):
    return folder_support.selected_gallery_assets(s, project_id, ids)


# Resolve these at request time so isolated app/test configurations remain effective.
app.include_router(event_routes.create_router(lambda: Session))
app.include_router(image_tag_routes.create_router(lambda: Session, lambda: DATA))
app.include_router(workflow_routes.create_router(lambda: Session))
app.include_router(run_routes.create_router(lambda: Session, lambda: DATA, lambda: mark_project_edited))
app.include_router(settings_routes.create_router(lambda: Session))
app.include_router(developer_routes.create_router(lambda: Session, lambda: DATA, lambda: scoped_folders, lambda: mark_project_edited))
app.include_router(project_export_routes.create_router(lambda: Session, lambda: DATA, lambda: datetime))
app.include_router(project_routes.create_router(lambda: Session, lambda: DATA, lambda: mark_project_edited))
app.include_router(finish_routes.create_router(lambda: Session, lambda: DATA, lambda: mark_project_edited))
app.include_router(folder_routes.create_router(lambda: SimpleNamespace(
    session_factory=Session, folder_scope=folder_scope, folder_by_id=folder_by_id,
    folder_name_available=folder_name_available, scoped_folders=scoped_folders,
    delete_gallery_assets=delete_gallery_assets, cleanup_deleted_folder_assets=cleanup_deleted_folder_assets,
)))

app.include_router(card_routes.create_router(lambda: SimpleNamespace(
    session_factory=Session, data_dir=DATA, mark_edited=mark_project_edited,
    validate_preset_source=validate_preset_source, retain_preset_source=retain_preset_source,
    archive_card=archive_card, save_card_record=save_card_record, selected_cards=selected_cards,
)))
app.include_router(saved_routes.create_router(lambda: SimpleNamespace(
    session_factory=Session, mark_edited=mark_project_edited, selected_cards=selected_cards,
    save_card_record=save_card_record, card_data=card_data, saved_connection=saved_connection,
    saved_draft_card=saved_draft_card, link_saved_draft=link_saved_draft,
    retain_preset_source=retain_preset_source, validate_preset_source=validate_preset_source,
)))
app.include_router(template_routes.create_router(lambda: SimpleNamespace(
    session_factory=Session, mark_edited=mark_project_edited, preset_update_target=preset_update_target,
    template_revisions=template_revisions, template_detail=template_detail, editable_template=editable_template,
    materialize_template_saved_cards=materialize_template_saved_cards,
    prepare_draft_character_cards=prepare_draft_character_cards, validate_template_sources=validate_template_sources,
    retain_preset_source=retain_preset_source, card_data=card_data,
)))
app.include_router(preset_routes.create_router(lambda: Session))
app.include_router(asset_routes.create_router(lambda: SimpleNamespace(
    session_factory=Session, data_dir=DATA, mark_edited=mark_project_edited,
    delete_gallery_assets=delete_gallery_assets, scoped_folders=scoped_folders,
    cleanup_deleted_folder_assets=cleanup_deleted_folder_assets, selected_gallery_assets=selected_gallery_assets,
)))
DIST=ROOT/'frontend'/'dist'
if DIST.is_dir():
    app.mount('/',StaticFiles(directory=DIST,html=True),name='frontend')
