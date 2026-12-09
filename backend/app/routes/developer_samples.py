"""Developer-only sample character HTTP endpoints."""
from fastapi import APIRouter, HTTPException, Request

from ..domain import DeveloperSamplesToggleIn
from ..services import developer_samples


def require_developer_mode(request: Request):
    if not request.app.state.developer_mode:
        raise HTTPException(status_code=403, detail='Developer mode is disabled.')


def create_router(session_factory, data_dir, folders, mark_edited, require_no_linked_dependents):
    router = APIRouter()

    @router.get('/api/developer/sample-characters')
    def developer_sample_status(request: Request):
        require_developer_mode(request)
        return developer_samples.developer_sample_status(session_factory())

    @router.post('/api/developer/sample-characters/toggle')
    def toggle_developer_samples(request: Request, body: DeveloperSamplesToggleIn):
        require_developer_mode(request)
        return developer_samples.toggle_developer_samples(session_factory(), data_dir(), folders(), mark_edited(), require_no_linked_dependents(), body)

    return router
