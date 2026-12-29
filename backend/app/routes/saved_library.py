"""HTTP endpoints for saved cards."""
from fastapi import APIRouter, Body
from ..domain import SavedTagRemovalIn, SavedCardIn, BatchSaveCardsIn, BatchSaveReviewIn, BatchTemplateIn, SavedDraftIn, SavedRevisionIn, SavedRestoreIn, SavedAddIn
from ..services import saved_library


def create_router(dependencies):
    router = APIRouter()

    @router.get('/api/saved-card-tags')
    def saved_card_tags():
        return saved_library.saved_card_tags(dependencies())

    @router.post('/api/saved-card-tags/remove')
    def remove_saved_card_tag(body: SavedTagRemovalIn):
        return saved_library.remove_saved_card_tag(dependencies(), body)

    @router.get('/api/saved-cards')
    def saved_cards(include_archived: bool = False):
        return saved_library.saved_cards(dependencies(), include_archived)

    @router.get('/api/saved-cards/{id}')
    def saved_card_detail(id: str):
        return saved_library.saved_card_detail(dependencies(), id)

    @router.post('/api/saved-cards', status_code=201)
    def save_card(body: SavedCardIn):
        return saved_library.save_card(dependencies(), body)

    @router.post('/api/projects/{id}/cards/batch-save', status_code=201)
    def batch_save_cards(id: str, body: BatchSaveCardsIn):
        return saved_library.batch_save_cards(dependencies(), id, body)

    @router.post('/api/projects/{id}/cards/batch-save-review')
    def batch_save_review(id: str, body: BatchSaveReviewIn):
        return saved_library.batch_save_review(dependencies(), id, body)

    @router.post('/api/projects/{id}/cards/batch-template', status_code=201)
    def batch_save_template(id: str, body: BatchTemplateIn):
        return saved_library.batch_save_template(dependencies(), id, body)

    @router.post('/api/saved-cards/drafts', status_code=201)
    def save_card_draft(body: SavedDraftIn):
        return saved_library.save_card_draft(dependencies(), body)

    @router.put('/api/saved-cards/{id}')
    def save_card_revision(id: str, body: SavedRevisionIn):
        return saved_library.save_card_revision(dependencies(), id, body)

    @router.post('/api/saved-cards/{id}/revisions/{revision}/restore')
    def restore_saved_revision(id: str, revision: int, body: SavedRestoreIn):
        return saved_library.restore_saved_revision(dependencies(), id, revision, body)

    @router.delete('/api/saved-cards/{id}')
    def delete_saved_card(id: str):
        return saved_library.delete_saved_card(dependencies(), id)

    @router.post('/api/saved-cards/{id}/restore')
    def restore_saved_card(id: str):
        return saved_library.restore_saved_card(dependencies(), id)

    @router.post('/api/projects/{id}/saved-cards/{saved_id}', status_code=201)
    def add_saved_card(id: str, saved_id: str, body: SavedAddIn = Body(default_factory=SavedAddIn)):
        return saved_library.add_saved_card(dependencies(), id, saved_id, body)

    return router
