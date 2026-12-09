"""HTTP endpoints for primitive presets."""
from fastapi import APIRouter, Request
from ..domain import PrimitivePresetIn, PrimitivePresetRevisionIn, PresetArchiveIn, BuiltinPresetMutationIn, PresetCleanupIn
from ..services import primitive_presets as preset_service


def create_router(session_factory):
    router = APIRouter()

    @router.get('/api/presets')
    def presets():
        return preset_service.presets(session_factory())

    @router.get('/api/primitive-presets')
    def primitive_presets(request: Request, include_archived: bool = False):
        return preset_service.primitive_presets(session_factory(), request.app.state.developer_mode, include_archived)

    @router.post('/api/primitive-presets', status_code=201)
    def create_primitive_preset(body: PrimitivePresetIn):
        return preset_service.create_primitive_preset(session_factory(), body)

    @router.put('/api/primitive-presets/{id}')
    def revise_primitive_preset(id: str, body: PrimitivePresetRevisionIn, request: Request):
        return preset_service.revise_primitive_preset(session_factory(), id, body, request.app.state.developer_mode)

    @router.post('/api/primitive-presets/{id}/archive')
    def archive_primitive_preset(id: str, request: Request, body: PresetArchiveIn | None = None):
        return preset_service.archive_primitive_preset(session_factory(), id, request.app.state.developer_mode, body)

    @router.post('/api/primitive-presets/{id}/restore')
    def restore_primitive_preset(id: str, request: Request, body: PresetArchiveIn | None = None):
        return preset_service.restore_primitive_preset(session_factory(), id, request.app.state.developer_mode, body)

    @router.post('/api/primitive-presets/{id}/promote', status_code=201)
    def promote_primitive_preset(id: str, body: BuiltinPresetMutationIn, request: Request):
        return preset_service.promote_primitive_preset(session_factory(), id, body, request.app.state.developer_mode)

    @router.post('/api/primitive-presets/{id}/cleanup')
    def cleanup_primitive_preset(id: str, body: PresetCleanupIn):
        return preset_service.cleanup_primitive_preset(session_factory(), id, body)

    return router
