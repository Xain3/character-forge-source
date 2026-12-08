"""HTTP endpoints for card sets and preset updates."""
from fastapi import APIRouter
from ..domain import PresetUpdateIn, TemplateSavedCardsIn, TemplateDraftIn, TemplateUpdateIn, TemplateIn, TemplateApplyIn
from ..services import templates


def create_router(dependencies):
    router = APIRouter()

    @router.get('/api/card-templates')
    def card_templates():
        return templates.card_templates(dependencies())

    @router.get('/api/preset-updates/{kind}/{id}')
    def preview_preset_update(kind: str, id: str, card_id: str | None = None):
        return templates.preview_preset_update(dependencies(), kind, id, card_id)

    @router.post('/api/preset-updates/{kind}/{id}')
    def apply_preset_update(kind: str, id: str, body: PresetUpdateIn, card_id: str | None = None):
        return templates.apply_preset_update(dependencies(), kind, id, body, card_id)

    @router.get('/api/card-templates/{id}')
    def get_card_template(id: str):
        return templates.get_card_template(dependencies(), id)

    @router.post('/api/card-templates/{id}/saved-cards', status_code=201)
    def save_template_cards(id: str, body: TemplateSavedCardsIn):
        return templates.save_template_cards(dependencies(), id, body)

    @router.post('/api/card-templates/drafts', status_code=201)
    def create_card_template_draft(body: TemplateDraftIn):
        return templates.create_card_template_draft(dependencies(), body)

    @router.put('/api/card-templates/{id}')
    def update_card_template(id: str, body: TemplateUpdateIn):
        return templates.update_card_template(dependencies(), id, body)

    @router.post('/api/card-templates/{id}/revisions/{revision}/restore')
    def restore_card_template_revision(id: str, revision: int):
        return templates.restore_card_template_revision(dependencies(), id, revision)

    @router.post('/api/card-templates', status_code=201)
    def create_card_template(body: TemplateIn):
        return templates.create_card_template(dependencies(), body)

    @router.delete('/api/card-templates/{id}')
    def delete_card_template(id: str):
        return templates.delete_card_template(dependencies(), id)

    @router.post('/api/projects/{id}/card-templates/{template_id}', status_code=201)
    def apply_card_template(id: str, template_id: str, body: TemplateApplyIn | None = None):
        return templates.apply_card_template(dependencies(), id, template_id, body)

    return router
