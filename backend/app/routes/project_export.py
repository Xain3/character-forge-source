"""HTTP responses for project export archives."""
from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from ..domain import ProjectExportIn
from ..services import project_export


def create_router(session_factory, data_dir, clock):
    router = APIRouter()

    @router.get('/api/projects/{id}/export')
    def export(id: str):
        buffer, disposition = project_export.export(session_factory(), data_dir(), clock(), id)
        return StreamingResponse(buffer, media_type='application/zip', headers={'Content-Disposition': disposition})

    @router.post('/api/projects/{id}/export')
    def export_with_options(id: str, body: ProjectExportIn):
        buffer, disposition = project_export.export_with_options(session_factory(), data_dir(), clock(), id, body)
        return StreamingResponse(buffer, media_type='application/zip', headers={'Content-Disposition': disposition})

    return router
