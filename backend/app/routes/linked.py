"""HTTP endpoints for linked characters and preservation operations."""
from typing import Literal
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import ValidationError
from ..domain import LinkedCardCreateIn, LinkedCardEditIn, ClearPreviewIn, IndependentVariantIn, LinkedDetachIn, LinkedItemVisibilityIn, LinkedFieldOperationIn, LinkedClearIn, GalleryDeleteApplyIn, GalleryDeletePreviewIn, MainImageIn, PresetUpdateIn, PreserveCardChoiceIn, PreserveReferenceChoiceIn, ProjectNameIn
from ..services import instruction_patches, linked_operations
from ..domain import (ProjectField, InstructionPatchIn, InstructionPatchEditIn,
                      InstructionPatchPreviewIn, InstructionPatchApplyIn)


def create_router(dependencies):
    router = APIRouter()

    @router.get('/api/instruction-patches')
    def instruction_patch_library():
        return instruction_patches.library(dependencies())

    @router.post('/api/instruction-patches', status_code=201)
    def create_instruction_patch(body: InstructionPatchIn):
        return instruction_patches.save(dependencies(), body)

    @router.put('/api/instruction-patches/{patch_id}')
    def update_instruction_patch(patch_id: str, body: InstructionPatchEditIn):
        return instruction_patches.save(dependencies(), body, patch_id)

    @router.post('/api/projects/{id}/instruction-patches/preview')
    def preview_instruction_patches(id: str, body: InstructionPatchPreviewIn):
        return instruction_patches.review(dependencies(), id, body)

    @router.post('/api/projects/{id}/instruction-patches/apply')
    def apply_instruction_patches(id: str, body: InstructionPatchApplyIn):
        return instruction_patches.review(dependencies(), id, body, apply=True)

    @router.post('/api/projects/{id}/independent-variants', status_code=201)
    def create_independent_variant(id: str, body: IndependentVariantIn):
        return linked_operations.create_independent_variant(dependencies(), id, body)

    @router.post('/api/projects/{id}/linked-variants', status_code=201)
    def create_linked_variant(id: str, body: ProjectNameIn):
        return linked_operations.create_linked_variant(dependencies(), id, body)

    @router.post('/api/projects/{id}/linked-fields/{field}')
    def edit_linked_field(id: str, field: ProjectField, body: LinkedFieldOperationIn):
        return linked_operations.edit_linked_field(dependencies(), id, field, body)

    @router.post('/api/projects/{id}/linked-overrides/clear')
    def clear_linked_overrides(id: str, body: LinkedClearIn):
        return linked_operations.clear_linked_overrides(dependencies(), id, body)

    @router.post('/api/projects/{id}/linked-cards/{card_id}/fields/{field}')
    def edit_linked_card_field(id: str, card_id: str, field: str, body: LinkedFieldOperationIn):
        return linked_operations.edit_linked_card_field(dependencies(), id, card_id, field, body)

    @router.post('/api/projects/{id}/linked-cards/{card_id}/detach')
    def detach_linked_card(id: str, card_id: str, body: LinkedDetachIn):
        return linked_operations.detach_linked_card(dependencies(), id, card_id, body)

    @router.get('/api/projects/{id}/linked-dependents')
    def project_linked_dependents(id: str):
        return linked_operations.project_linked_dependents(dependencies(), id)

    @router.get('/api/projects/{id}/linked-state')
    def project_linked_state(id: str):
        return linked_operations.project_linked_state(dependencies(), id)

    @router.get('/api/projects/{project_id}/cards/{id}/linked-dependents')
    def card_linked_dependents(project_id: str, id: str):
        return linked_operations.card_linked_dependents(dependencies(), project_id, id)

    @router.get('/api/projects/{project_id}/cards/{id}/preservation')
    def card_preservation_preview(project_id: str, id: str):
        return linked_operations.card_preservation_preview(dependencies(), project_id, id)

    @router.post('/api/projects/{project_id}/cards/{id}/preserve-and-remove')
    def preserve_and_remove_card(project_id: str, id: str, body: PreserveCardChoiceIn):
        return linked_operations.preserve_and_remove_card(dependencies(), project_id, id, body)

    @router.get('/api/assets/{id}/linked-dependents')
    def reference_linked_dependents(id: str):
        return linked_operations.reference_linked_dependents(dependencies(), id)

    @router.get('/api/assets/{id}/reference/preservation')
    def reference_preservation_preview(id: str):
        return linked_operations.reference_preservation_preview(dependencies(), id)

    @router.get('/api/projects/{id}/references/{asset_id}/preservation')
    def project_reference_preservation_preview(id: str, asset_id: str):
        return linked_operations.project_reference_preview(dependencies(), id, asset_id)

    @router.get('/api/projects/{id}/references/{asset_id}/replacement')
    def reference_replacement_preview(id: str, asset_id: str):
        return linked_operations.project_reference_preview(dependencies(), id, asset_id, replacing=True)

    @router.post('/api/projects/{id}/references/{asset_id}/preserve-and-remove')
    def remove_project_reference(id: str, asset_id: str, body: PreserveReferenceChoiceIn):
        return linked_operations.remove_project_reference(dependencies(), id, asset_id, body)

    @router.post('/api/assets/{id}/reference/preserve-and-remove')
    def preserve_and_remove_reference(id: str, body: PreserveReferenceChoiceIn):
        return linked_operations.preserve_and_remove_reference(dependencies(), id, body)

    @router.post('/api/projects/{id}/detach-linked')
    def detach_linked_project(id: str, body: LinkedDetachIn):
        return linked_operations.detach_linked_project(dependencies(), id, body)

    @router.post('/api/projects/{id}/linked-items/{kind}/visibility')
    def set_linked_item_visibility(id: str, kind: Literal['cards', 'references'], body: LinkedItemVisibilityIn):
        return linked_operations.set_linked_item_visibility(dependencies(), id, kind, body)

    @router.post('/api/projects/{id}/linked-cards', status_code=201)
    def create_linked_card(id: str, body: LinkedCardCreateIn):
        return linked_operations.create_linked_card(dependencies(), id, body)

    @router.put('/api/projects/{id}/linked-cards/{card_id}')
    def edit_linked_local_card(id: str, card_id: str, body: LinkedCardEditIn):
        return linked_operations.edit_linked_local_card(dependencies(), id, card_id, body)

    @router.post('/api/projects/{id}/cards/{card_id}/preview/clear')
    def clear_project_card_preview(id: str, card_id: str, body: ClearPreviewIn):
        return linked_operations.clear_project_card_preview(dependencies(), id, card_id, body)

    @router.post('/api/projects/{id}/cards/{card_id}/main-image')
    def set_project_card_main_image(id: str, card_id: str, body: MainImageIn):
        return linked_operations.set_project_card_main_image(dependencies(), id, card_id, body)

    @router.post('/api/projects/{id}/cards/{card_id}/generate', status_code=201)
    def generate_project_card_from_scratch(id: str, card_id: str):
        return linked_operations.generate_project_card_from_scratch(dependencies(), id, card_id)

    @router.post('/api/projects/{id}/linked-cards/{card_id}/remove')
    def remove_linked_local_card(id: str, card_id: str, body: LinkedDetachIn):
        return linked_operations.remove_linked_local_card(dependencies(), id, card_id, body)

    @router.get('/api/projects/{id}/linked-cards/{card_id}/preset-update')
    def preview_linked_preset_update(id: str, card_id: str):
        return linked_operations.preview_linked_preset_update(dependencies(), id, card_id)

    @router.post('/api/projects/{id}/linked-cards/{card_id}/preset-update')
    def apply_linked_preset_update(id: str, card_id: str, body: PresetUpdateIn):
        return linked_operations.apply_linked_preset_update(dependencies(), id, card_id, body)

    @router.post('/api/projects/{id}/linked-references/{asset_id}/remove')
    def remove_linked_local_reference(id: str, asset_id: str, body: LinkedDetachIn):
        return linked_operations.remove_linked_local_reference(dependencies(), id, asset_id, body)

    @router.post('/api/projects/{id}/assets/batch-delete/preview')
    def preview_selected_gallery_delete(id: str, body: GalleryDeletePreviewIn):
        return linked_operations.preview_selected_gallery_delete(dependencies(), id, body)

    @router.post('/api/projects/{id}/assets/batch-delete/apply')
    def apply_selected_gallery_delete(id: str, body: GalleryDeleteApplyIn):
        return linked_operations.apply_selected_gallery_delete(dependencies(), id, body)

    @router.post('/api/projects/{id}/references/{asset_id}/replace', status_code=201)
    async def replace_reference(id: str, asset_id: str, file: UploadFile = File(...), review: str = Form(...)):
        try:
            body = PreserveReferenceChoiceIn.model_validate_json(review)
        except ValidationError as exc:
            raise HTTPException(422, 'Invalid replacement review.') from exc
        if not body.confirmed or body.choices is None:
            raise HTTPException(400, 'Confirm the reference replacement and branch choices first.')
        data = await file.read(20 * 1024 * 1024 + 1)
        return linked_operations.replace_reference(dependencies(), id, asset_id, body, data, file.filename)

    return router
