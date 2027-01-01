from contextlib import asynccontextmanager
from datetime import datetime
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from .db import Session, DATA, ROOT
from .service import mark_project_edited
from . import custom_providers, recovery_snapshot
from .domain import CustomProviderIn
from .character_markers import assign_missing
from .config import developer_mode_enabled, load_config
from .services import folder_support, projects as project_service
from .model_resolution import prompt_choices, registered_providers
from .services.dependencies import EditDependencies, GalleryDependencies
from .services.folder_support import folder_by_id, scoped_folders
from .services.linked_support import require_no_linked_dependents
from .routes import events as event_routes, image_tags as image_tag_routes, developer_samples as developer_routes
from .routes import project_export as project_export_routes, finish as finish_routes, projects as project_routes, folders as folder_routes, templates as template_routes, saved_library as saved_routes, cards as card_routes, assets as asset_routes, linked as linked_routes
from .routes import primitive_presets as preset_routes, runs as run_routes
from .routes import studio_settings as settings_routes, workflows as workflow_routes
from .routes import custom_providers as custom_provider_routes


@asynccontextmanager
async def lifespan(app):
    from alembic.config import Config
    from alembic import command
    app.state.language_config = load_config()
    app.state.developer_mode = developer_mode_enabled()
    command.upgrade(Config(str(ROOT / 'backend' / 'alembic.ini')), 'head')
    assign_missing(Session)
    custom_providers.sync_registry(Session)
    cleanup_incomplete_project_copies()
    cleanup_deleted_folder_assets()
    recovery_snapshot.cleanup_after_commit(session_factory=Session, data_dir=DATA)
    yield
app = FastAPI(title='Character Forge', lifespan=lifespan)

@app.exception_handler(ValueError)
async def invalid(request, exc):
    return JSONResponse(status_code=400, content={'detail': str(exc)})

@app.exception_handler(RequestValidationError)
async def invalid_request(request, exc):
    # Default validation errors echo the submitted input, which can include an API key.
    if not request.url.path.startswith('/api/custom-providers'):
        return await request_validation_exception_handler(request, exc)
    details = []
    for error in exc.errors():
        field = error['loc'][-1] if error['loc'] else None
        message = error['msg'].removeprefix('Value error, ')
        details.append(f'{field}: {message}' if field in CustomProviderIn.model_fields else message)
    return JSONResponse(status_code=422, content={'detail': '; '.join(dict.fromkeys(details))})


@app.middleware('http')
async def provider_setup_headers(request: Request, call_next):
    path = request.url.path.lower()
    reason = custom_provider_routes.management_block_reason(request) if 'provider-setup.html' in path else None
    response = JSONResponse({'detail': reason}, status_code=403) if reason else await call_next(request)
    if 'provider-setup' in path or path.startswith('/api/custom-providers'):
        # The key entry page loads only its own assets and can never be framed.
        response.headers.update({
            'Content-Security-Policy': (
                "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; "
                "connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"
            ),
            'X-Frame-Options': 'DENY',
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
        })
    return response


@app.middleware('http')
async def local_origin(request: Request, call_next):
    # Local-only app: prevent cross-origin sites from submitting localhost jobs.
    origin = request.headers.get('origin')
    if origin and origin != str(request.base_url).rstrip('/'):
        return JSONResponse(status_code=403, content={'detail': 'Cross-origin requests are not allowed.'})
    return await call_next(request)

@app.get('/api/health')
def health(): return {'status': 'ok'}
@app.get('/api/frontend-config')
def frontend_config(request: Request):
    config = {
        'frontend_language': request.app.state.language_config.frontend_language,
        'developer_mode': request.app.state.developer_mode,
    }
    with Session() as s:
        choices = [choice for spec in registered_providers() for choice in prompt_choices(s, spec)
                   if not choice['availability_reason']]
    if choices:
        config['prompt_images'] = any(choice['image_input'] for choice in choices)
        config['prompt_assistance'] = True
    return config


def folder_name_available(s, kind, project_id, name, except_id=None):
    return folder_support.folder_name_available(scoped_folders, s, kind, project_id, name, except_id)


def delete_gallery_assets(s, project_id, items, reviewed_sources=()):
    return folder_support.delete_gallery_assets(mark_project_edited, require_no_linked_dependents, s, project_id, items, reviewed_sources)


def cleanup_deleted_folder_assets():
    return folder_support.cleanup_deleted_folder_assets(DATA, Session)


def cleanup_incomplete_project_copies():
    return project_service.cleanup_incomplete_project_copies(DATA, Session)


def edit_dependencies() -> EditDependencies:
    return EditDependencies(Session, DATA, mark_project_edited)


def gallery_dependencies() -> GalleryDependencies:
    return GalleryDependencies(
        session_factory=Session, data_dir=DATA, mark_edited=mark_project_edited,
        scoped_folders=scoped_folders, folder_by_id=folder_by_id,
        folder_name_available=folder_name_available, delete_gallery_assets=delete_gallery_assets,
        cleanup_deleted_folder_assets=cleanup_deleted_folder_assets,
    )


app.include_router(project_routes.create_router(lambda: Session, lambda: DATA, lambda: mark_project_edited, lambda: require_no_linked_dependents))
app.include_router(project_export_routes.create_router(lambda: Session, lambda: DATA, lambda: datetime))
app.include_router(finish_routes.create_router(lambda: Session, lambda: DATA, lambda: mark_project_edited))
app.include_router(folder_routes.create_router(gallery_dependencies))
app.include_router(developer_routes.create_router(lambda: Session, lambda: DATA, lambda: scoped_folders, lambda: mark_project_edited, lambda: require_no_linked_dependents))
app.include_router(template_routes.create_router(edit_dependencies))
app.include_router(saved_routes.create_router(edit_dependencies))
app.include_router(card_routes.create_router(edit_dependencies))
app.include_router(asset_routes.create_router(gallery_dependencies))
app.include_router(linked_routes.create_router(gallery_dependencies))
app.include_router(event_routes.create_router(lambda: Session))
app.include_router(image_tag_routes.create_router(lambda: Session, lambda: DATA))
app.include_router(preset_routes.create_router(lambda: Session))
app.include_router(run_routes.create_router(lambda: Session, lambda: DATA, lambda: mark_project_edited))
app.include_router(settings_routes.create_router(lambda: Session))
app.include_router(custom_provider_routes.create_router(lambda: Session))
app.include_router(workflow_routes.create_router(lambda: Session))

DIST=ROOT/'frontend'/'dist'
if DIST.is_dir():
    app.mount('/',StaticFiles(directory=DIST,html=True),name='frontend')
