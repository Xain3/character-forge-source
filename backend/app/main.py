from contextlib import asynccontextmanager
from datetime import datetime
from fastapi import FastAPI, Request
from fastapi.staticfiles import StaticFiles
from .db import Session, DATA, ROOT
from .service import mark_project_edited
from . import recovery_snapshot
from .config import developer_mode_enabled, load_config
from .services import preset_sources, folder_support, linked_support, card_support, template_support, gallery_support, projects as project_service
from .routes import events as event_routes, image_tags as image_tag_routes, developer_samples as developer_routes
from .routes import project_export as project_export_routes, finish as finish_routes, projects as project_routes, folders as folder_routes, templates as template_routes, saved_library as saved_routes, cards as card_routes, assets as asset_routes, linked as linked_routes
from types import SimpleNamespace
from .routes import primitive_presets as preset_routes, runs as run_routes
from .routes import studio_settings as settings_routes, workflows as workflow_routes


@asynccontextmanager
async def lifespan(app):
    from alembic.config import Config
    from alembic import command
    app.state.language_config = load_config()
    app.state.developer_mode = developer_mode_enabled()
    command.upgrade(Config(str(ROOT / 'backend' / 'alembic.ini')), 'head')
    cleanup_incomplete_project_copies()
    cleanup_deleted_folder_assets()
    recovery_snapshot.cleanup_after_commit(session_factory=Session, data_dir=DATA)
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


def linked_dependents(s, project_id, item_id=None, kind=None):
    return linked_support.linked_dependents(s, project_id, item_id, kind)

def require_no_linked_dependents(s, project_id, item_id=None, kind=None):
    return linked_support.require_no_linked_dependents(linked_dependents, s, project_id, item_id, kind)

def require_unlinked_card_operation(s, project_id):
    return linked_support.require_unlinked_card_operation(s, project_id)

def validate_linked_descendants(s, project_id):
    return linked_support.validate_linked_descendants(s, project_id)

def delete_gallery_assets(s, project_id, items, additional_deleting=()):
    return folder_support.delete_gallery_assets(mark_project_edited, require_no_linked_dependents, s, project_id, items, additional_deleting)


def cleanup_deleted_folder_assets():
    return folder_support.cleanup_deleted_folder_assets(DATA, Session)


def cleanup_incomplete_project_copies():
    return project_service.cleanup_incomplete_project_copies(DATA, Session)


def require_project_card(s, project_id, card_id):
    return linked_support.require_project_card(s, project_id, card_id)


def archive_card(s, card):
    return card_support.archive_card(require_no_linked_dependents, s, card)


def check_linked_archived_card(s, project, archived, request):
    return linked_support.check_linked_archived_card(s, project, archived, request)


def selected_cards(s, project_id, ids):
    return card_support.selected_cards(require_unlinked_card_operation, s, project_id, ids)

def linked_batch_selection(s, project, ids, expected_version):
    return linked_support.linked_batch_selection(s, project, ids, expected_version)

def linked_batch_set(s, project, state, origins, card, field, value):
    return linked_support.linked_batch_set(s, project, state, origins, card, field, value)

def linked_batch_finish(s, project, state):
    return linked_support.linked_batch_finish(mark_project_edited, validate_linked_descendants, s, project, state)

def linked_apply_content(s, project, state, origins, card, data):
    return linked_support.linked_apply_content(linked_batch_set, s, project, state, origins, card, data)

def batch_connection(project, card, by_id, include_connection):
    return linked_support.batch_connection(project, card, by_id, include_connection)

def batch_save_linked_card(s, project, state, origins, card, by_id, include_connection):
    return linked_support.batch_save_linked_card(batch_connection, card_data, linked_batch_set, s, project, state, origins, card, by_id, include_connection)


def card_data(card):
    return card_support.card_data(card)

def save_card_record(s, project, card, include_connection, title=None):
    return card_support.save_card_record(mark_project_edited, card_data, require_unlinked_card_operation, s, project, card, include_connection, title)


def saved_draft_card(s, body):
    return card_support.saved_draft_card(require_unlinked_card_operation, s, body)


def saved_connection(s, body, card):
    return card_support.saved_connection(s, body, card)


def link_saved_draft(s, card, body, saved, number, trusted=None):
    return card_support.link_saved_draft(mark_project_edited, retain_preset_source, validate_linked_descendants, s, card, body, saved, number, trusted)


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

def gallery_folder_membership_version(folders):
    return gallery_support.gallery_folder_membership_version(folders)

def reviewed_gallery_delete_context(s, project_id, asset_ids, folder_review):
    return gallery_support.reviewed_gallery_delete_context(folder_by_id, gallery_folder_membership_version, scoped_folders, s, project_id, asset_ids, folder_review)

def preview_gallery_delete(s, project_id, asset_ids, folder_review):
    return gallery_support.preview_gallery_delete(linked_dependents, reviewed_gallery_delete_context, s, project_id, asset_ids, folder_review)


def validate_reference_asset_deletion(s, project_id, items, deleting_ids):
    return gallery_support.validate_reference_asset_deletion(DATA, s, project_id, items, deleting_ids)


# Image tags have stable IDs, so renames do not rewrite each asset.


app.include_router(project_routes.create_router(lambda: Session, lambda: DATA, lambda: mark_project_edited, lambda: require_no_linked_dependents))
app.include_router(project_export_routes.create_router(lambda: Session, lambda: DATA, lambda: datetime))
app.include_router(finish_routes.create_router(lambda: Session, lambda: DATA, lambda: mark_project_edited))
app.include_router(folder_routes.create_router(lambda: SimpleNamespace(
    session_factory=Session, data_dir=DATA, folder_scope=folder_scope, folder_by_id=folder_by_id,
    folder_name_available=folder_name_available, scoped_folders=scoped_folders,
    delete_gallery_assets=delete_gallery_assets, cleanup_deleted_folder_assets=cleanup_deleted_folder_assets,
    require_no_linked_dependents=require_no_linked_dependents,
)))
app.include_router(developer_routes.create_router(lambda: Session, lambda: DATA, lambda: scoped_folders, lambda: mark_project_edited, lambda: require_no_linked_dependents))
app.include_router(template_routes.create_router(lambda: SimpleNamespace(
    session_factory=Session, mark_edited=mark_project_edited, preset_update_target=preset_update_target,
    template_revisions=template_revisions, template_detail=template_detail, editable_template=editable_template,
    materialize_template_saved_cards=materialize_template_saved_cards,
    prepare_draft_character_cards=prepare_draft_character_cards, validate_template_sources=validate_template_sources,
    retain_preset_source=retain_preset_source, card_data=card_data,
    require_unlinked_card_operation=require_unlinked_card_operation, validate_linked_descendants=validate_linked_descendants,
)))
app.include_router(saved_routes.create_router(lambda: SimpleNamespace(
    session_factory=Session, mark_edited=mark_project_edited, selected_cards=selected_cards,
    save_card_record=save_card_record, card_data=card_data, saved_connection=saved_connection,
    saved_draft_card=saved_draft_card, link_saved_draft=link_saved_draft,
    retain_preset_source=retain_preset_source, validate_preset_source=validate_preset_source,
    batch_save_linked_card=batch_save_linked_card, linked_batch_finish=linked_batch_finish,
    linked_batch_selection=linked_batch_selection, batch_connection=batch_connection,
    linked_batch_set=linked_batch_set, linked_apply_content=linked_apply_content,
    validate_linked_descendants=validate_linked_descendants,
)))
app.include_router(card_routes.create_router(lambda: SimpleNamespace(
    session_factory=Session, data_dir=DATA, mark_edited=mark_project_edited,
    validate_preset_source=validate_preset_source, retain_preset_source=retain_preset_source,
    archive_card=archive_card, save_card_record=save_card_record, selected_cards=selected_cards,
    validate_linked_descendants=validate_linked_descendants, require_unlinked_card_operation=require_unlinked_card_operation,
    card_data=card_data, check_linked_archived_card=check_linked_archived_card,
    linked_batch_finish=linked_batch_finish, linked_batch_selection=linked_batch_selection, linked_batch_set=linked_batch_set,
)))
app.include_router(asset_routes.create_router(lambda: SimpleNamespace(
    session_factory=Session, data_dir=DATA, mark_edited=mark_project_edited,
    delete_gallery_assets=delete_gallery_assets, scoped_folders=scoped_folders,
    cleanup_deleted_folder_assets=cleanup_deleted_folder_assets, selected_gallery_assets=selected_gallery_assets,
    require_no_linked_dependents=require_no_linked_dependents,
)))
app.include_router(linked_routes.create_router(lambda: SimpleNamespace(
    session_factory=Session, data_dir=DATA, mark_edited=mark_project_edited,
    archive_card=archive_card,
    cleanup_deleted_folder_assets=cleanup_deleted_folder_assets,
    delete_gallery_assets=delete_gallery_assets,
    folder_by_id=folder_by_id,
    linked_apply_content=linked_apply_content,
    linked_batch_finish=linked_batch_finish,
    linked_batch_selection=linked_batch_selection,
    linked_batch_set=linked_batch_set,
    linked_dependents=linked_dependents,
    preview_gallery_delete=preview_gallery_delete,
    require_no_linked_dependents=require_no_linked_dependents,
    require_project_card=require_project_card,
    retain_preset_source=retain_preset_source,
    reviewed_gallery_delete_context=reviewed_gallery_delete_context,
    scoped_folders=scoped_folders,
    validate_linked_descendants=validate_linked_descendants,
    validate_preset_source=validate_preset_source,
    validate_reference_asset_deletion=validate_reference_asset_deletion,
)))
app.include_router(event_routes.create_router(lambda: Session))
app.include_router(image_tag_routes.create_router(lambda: Session, lambda: DATA))
app.include_router(preset_routes.create_router(lambda: Session))
app.include_router(run_routes.create_router(lambda: Session, lambda: DATA, lambda: mark_project_edited))
app.include_router(settings_routes.create_router(lambda: Session))
app.include_router(workflow_routes.create_router(lambda: Session))

DIST=ROOT/'frontend'/'dist'
if DIST.is_dir():
    app.mount('/',StaticFiles(directory=DIST,html=True),name='frontend')
