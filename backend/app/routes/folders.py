"""HTTP endpoints for character and gallery folders."""
from fastapi import APIRouter

from ..domain import FolderDeleteIn, FolderMembershipIn, FolderNameIn
from ..services import folders


def create_router(dependencies):
    router = APIRouter()

    @router.get('/api/folders/{scope}')
    def list_folders(scope: str):
        return folders.list_folders(dependencies(), scope)

    @router.post('/api/folders/{scope}', status_code=201)
    def create_folder(scope: str, body: FolderNameIn):
        return folders.create_folder(dependencies(), scope, body)

    @router.patch('/api/folders/{scope}/{folder_id}')
    def rename_folder(scope: str, folder_id: str, body: FolderNameIn):
        return folders.rename_folder(dependencies(), scope, folder_id, body)

    @router.put('/api/folders/{scope}/items/{item_id}')
    def set_folder_memberships(scope: str, item_id: str, body: FolderMembershipIn):
        return folders.set_folder_memberships(dependencies(), scope, item_id, body)

    @router.delete('/api/folders/{scope}/{folder_id}')
    def delete_folder(scope: str, folder_id: str):
        return folders.delete_folder(dependencies(), scope, folder_id)

    @router.post('/api/folders/{scope}/{folder_id}/delete')
    def delete_folder_contents(scope: str, folder_id: str, body: FolderDeleteIn):
        return folders.delete_folder_contents(dependencies(), scope, folder_id, body)

    return router
