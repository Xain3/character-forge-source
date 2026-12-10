"""HTTP endpoints for project cards."""
from fastapi import APIRouter, File, UploadFile

from ..domain import ArchivedCardActionIn, CardIn, CardEditIn, CardExportOptionsIn, ClearPreviewIn, MainImageIn, BatchTagIn, BatchCardsIn, BatchExportOptionsIn
from ..services import cards


def create_router(dependencies):
    router = APIRouter()

    @router.post('/api/projects/{id}/cards', status_code=201)
    def create_card(id: str, body: CardIn):
        return cards.create_card(dependencies(), id, body)

    @router.put('/api/cards/{id}')
    def edit_card(id: str, body: CardEditIn):
        return cards.edit_card(dependencies(), id, body)

    @router.put('/api/cards/{id}/export-options')
    def edit_card_export_options(id: str, body: CardExportOptionsIn):
        return cards.edit_card_export_options(dependencies(), id, body)

    @router.post('/api/cards/{id}/preview/clear')
    def clear_card_preview(id: str, body: ClearPreviewIn):
        return cards.clear_card_preview(dependencies(), id, body)

    @router.post('/api/cards/{id}/main-image')
    def set_card_main_image(id: str, body: MainImageIn):
        return cards.set_card_main_image(dependencies(), id, body)

    @router.post('/api/projects/{id}/cards/{card_id}/image', status_code=201)
    def upload_card_image(id: str, card_id: str, file: UploadFile = File(...)):
        data = file.file.read(20 * 1024 * 1024 + 1)
        return cards.upload_card_image(dependencies(), id, card_id, data, file.filename)

    @router.post('/api/cards/{id}/generate', status_code=201)
    def generate_card_from_scratch(id: str):
        return cards.generate_card_from_scratch(dependencies(), id)

    @router.delete('/api/cards/{id}')
    def delete_card(id: str):
        return cards.delete_card(dependencies(), id)

    @router.post('/api/projects/{id}/archived-cards/{card_id}/save', status_code=201)
    def save_archived_card(id: str, card_id: str, body: ArchivedCardActionIn | None = None):
        return cards.save_archived_card(dependencies(), id, card_id, body)

    @router.post('/api/projects/{id}/archived-cards/{card_id}/restore')
    def restore_archived_card(id: str, card_id: str, request: ArchivedCardActionIn | None = None):
        return cards.restore_archived_card(dependencies(), id, card_id, request)

    @router.delete('/api/projects/{id}/archived-cards/{card_id}')
    def permanently_delete_archived_card(id: str, card_id: str):
        return cards.permanently_delete_archived_card(dependencies(), id, card_id)

    @router.post('/api/projects/{id}/cards/batch-tags')
    def batch_tag_cards(id: str, body: BatchTagIn):
        return cards.batch_tag_cards(dependencies(), id, body)

    @router.post('/api/projects/{id}/cards/batch-delete')
    def batch_delete_cards(id: str, body: BatchCardsIn):
        return cards.batch_delete_cards(dependencies(), id, body)

    @router.post('/api/projects/{id}/cards/batch-export-options')
    def batch_edit_export_options(id: str, body: BatchExportOptionsIn):
        return cards.batch_edit_export_options(dependencies(), id, body)

    return router
