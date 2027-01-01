"""HTTP endpoints for imported workflows."""
from fastapi import APIRouter

from ..domain import WorkflowIn
from ..services import workflows as workflow_service


def create_router(session_factory):
    router = APIRouter()

    @router.get('/api/workflows')
    def workflows():
        return workflow_service.list_workflows(session_factory())

    @router.get('/api/workflow-presets')
    def workflow_presets():
        return workflow_service.list_presets()

    @router.post('/api/workflows', status_code=201)
    def workflow(body: WorkflowIn):
        return workflow_service.create_workflow(session_factory(), body)

    @router.post('/api/workflows/{id}/validate')
    def validate_workflow(id: str):
        return workflow_service.validate_workflow(session_factory(), id)

    return router
