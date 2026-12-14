"""HTTP endpoints for reference and gallery assets."""
from typing import Any
from fastapi import APIRouter, Body, File, Form, UploadFile
from fastapi.responses import FileResponse, Response, StreamingResponse
from ..domain import GalleryBatchIn, GalleryExportIn, ReuseGalleryAssetIn
from ..linked_persistence import REFERENCE_ROLES
from ..services import assets


def create_router(dependencies):
    router = APIRouter()

    @router.post('/api/projects/{id}/assets', status_code=201)
    async def upload(
        id: str,
        file: UploadFile = File(...),
        role: str = Form(...),
        expected_version: str | None = Form(None),
        remove_reference_ids: list[str] | None = Form(None),
    ):
        if role not in REFERENCE_ROLES: raise ValueError('Unknown image role')
        data = await file.read(20*1024*1024+1)
        return assets.upload(
            dependencies(), id, data, file.filename, role, expected_version, remove_reference_ids
        )

    @router.post('/api/projects/{id}/assets/{asset_id}/reference', status_code=201)
    def reuse_gallery_asset(id: str, asset_id: str, body: ReuseGalleryAssetIn):
        return assets.reuse_gallery_asset(dependencies(), id, asset_id, body)

    @router.delete('/api/assets/{id}/reference')
    def detach(id: str):
        return assets.detach(dependencies(), id)

    @router.get('/api/assets/{id}/file')
    def asset_file(id: str, download: bool = False):
        path, filename = assets.asset_file(dependencies(), id, download)
        return FileResponse(path, filename=filename)

    @router.post('/api/assets/{id}/export')
    def export_asset(id: str, body: Any = Body(...)):
        result, disposition = assets.export_asset(dependencies(), id, body)
        return Response(result.data, media_type=result.media_type, headers={'Content-Disposition': disposition, 'Cache-Control': 'no-store'})

    @router.delete('/api/assets/{id}')
    def delete_output(id: str):
        return assets.delete_output(dependencies(), id)

    @router.post('/api/projects/{id}/assets/batch-delete')
    def delete_selected_gallery_assets(id: str, body: GalleryBatchIn):
        return assets.delete_selected_gallery_assets(dependencies(), id, body)

    @router.post('/api/projects/{id}/assets/batch-export')
    def export_selected_gallery_assets(id: str, body: GalleryExportIn):
        stream, disposition = assets.export_selected_gallery_assets(dependencies(), id, body)
        return StreamingResponse(stream, media_type='application/zip', headers={'Content-Disposition': disposition, 'Cache-Control': 'no-store'})

    return router
