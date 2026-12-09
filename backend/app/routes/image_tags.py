"""HTTP endpoints for the image tag catalog."""
from typing import Literal

from fastapi import APIRouter
from fastapi.responses import FileResponse
from pydantic import Field, field_validator

from ..domain import Strict
from ..services import image_tags

class ImageTagNameIn(Strict):
    name: str = Field(min_length=1, max_length=40)

    @field_validator('name')
    @classmethod
    def normalize(cls, value):
        value = value.strip().lower()
        if not value or len(value) > 40: raise ValueError('Tag must contain 1 to 40 characters.')
        return value


class ImageTagRenameIn(ImageTagNameIn):
    merge: bool = False


class ImageTagBatchIn(Strict):
    asset_ids: list[str] = Field(min_length=1)
    tag_id: str
    action: Literal['add', 'remove']


def create_router(session_factory, data_dir):
    router = APIRouter()

    @router.get('/api/image-tags')
    def list_image_tags():
        return image_tags.list_image_tags(session_factory())

    @router.post('/api/image-tags', status_code=201)
    def create_image_tag(body: ImageTagNameIn):
        return image_tags.create_image_tag(session_factory(), body)

    @router.patch('/api/image-tags/{id}')
    def rename_image_tag(id: str, body: ImageTagRenameIn):
        return image_tags.rename_image_tag(session_factory(), id, body)

    @router.delete('/api/image-tags/{id}')
    def delete_image_tag(id: str):
        return image_tags.delete_image_tag(session_factory(), id)

    @router.post('/api/image-tags/batch')
    def batch_image_tags(body: ImageTagBatchIn):
        return image_tags.batch_image_tags(session_factory(), body)

    @router.get('/api/image-tags/assets/{id}/file')
    def image_tag_asset_file(id: str):
        return FileResponse(image_tags.image_tag_asset_file(session_factory(), data_dir(), id))

    @router.get('/api/image-tags/assets')
    def all_tagged_assets(include_trashed: bool = False):
        return image_tags.all_tagged_assets(session_factory(), include_trashed)

    return router
