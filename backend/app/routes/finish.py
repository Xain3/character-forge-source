"""HTTP endpoint for finishing a gallery image."""
from fastapi import APIRouter

from ..domain import FinishIn
from ..services import finish as finish_service


def create_router(session_factory, data_dir, mark_edited):
    router = APIRouter()

    @router.post('/api/assets/{id}/finish', status_code=201)
    def finish(id: str, body: FinishIn):
        return finish_service.finish(session_factory(), data_dir(), mark_edited(), id, body)

    return router
