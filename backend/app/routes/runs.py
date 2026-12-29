"""HTTP endpoints for generation runs."""
from typing import Literal

from fastapi import APIRouter
from fastapi.responses import FileResponse

from ..domain import HistoryVisibilityIn, RevisionIn, RunIn
from ..services import runs, revision_models


def create_router(session_factory, data_dir, mark_edited):
    router = APIRouter()

    @router.post('/api/projects/{id}/history/{action}')
    def history_visibility(id: str, action: Literal['clear', 'restore'], body: HistoryVisibilityIn):
        return runs.history_visibility(session_factory(), id, action, body)

    @router.post('/api/projects/{id}/runs', status_code=201)
    def run(id: str, body: RunIn):
        return runs.run(session_factory(), data_dir(), mark_edited(), id, body)

    @router.get('/api/runs/{id}/preview')
    def preview(id: str):
        return FileResponse(runs.preview(session_factory(), data_dir(), mark_edited(), id), headers={'Cache-Control': 'no-store'})

    @router.post('/api/runs/{id}/cancel')
    def cancel(id: str):
        return runs.cancel(session_factory(), data_dir(), mark_edited(), id)

    @router.post('/api/runs/{id}/retry')
    def retry(id: str):
        return runs.retry(session_factory(), data_dir(), mark_edited(), id)

    @router.post('/api/runs/{id}/select/{asset_id}')
    def select(id: str, asset_id: str):
        return runs.select(session_factory(), data_dir(), mark_edited(), id, asset_id)

    @router.get('/api/runs/{id}/edit-options')
    def edit_options(id: str, request_only: bool = False):
        return revision_models.edit_options(session_factory(), id, request_only)

    @router.post('/api/runs/{id}/revise', status_code=201)
    def revise(id: str, body: RevisionIn):
        return runs.revise(session_factory(), data_dir(), mark_edited(), id, body)

    return router
