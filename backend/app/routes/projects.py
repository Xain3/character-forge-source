"""HTTP endpoints for project lifecycle and views."""
from fastapi import APIRouter
from ..domain import CharacterMarkerIn
from ..domain import CharacterTagAssignment, CharacterTagRename, CharacterTagDelete
from ..services import character_tags

from ..domain import BulkCharacterTrashApplyIn, BulkCharacterTrashPreviewIn, CharacterCoverIn, DuplicateProjectIn, ProjectCreateIn, ProjectIn, ProjectInstructionsIn, ProjectNameIn, RestoreCurrentSourceIn, RestoreSnapshotIn, RestoreSourceChainIn
from ..services import projects as project_service, linked_recovery


def create_router(session_factory, data_dir, mark_edited, require_no_linked_dependents):
    router = APIRouter()

    @router.get('/api/character-tags')
    def list_character_tags():
        return character_tags.catalog(session_factory())

    @router.put('/api/character-tags/assignments')
    def assign_character_tags(body: CharacterTagAssignment):
        return character_tags.catalog(session_factory(), body)

    @router.patch('/api/character-tags/{tag_id}')
    def rename_character_tag(tag_id: str, body: CharacterTagRename):
        return character_tags.catalog(session_factory(), body, tag_id)

    @router.delete('/api/character-tags/{tag_id}')
    def delete_character_tag(tag_id: str, body: CharacterTagDelete):
        return character_tags.catalog(session_factory(), body, tag_id)

    @router.get('/api/projects')
    def projects():
        return project_service.projects(session_factory(), data_dir(), mark_edited())

    @router.get('/api/projects/trash')
    def trashed_projects():
        return project_service.trashed_projects(session_factory(), data_dir(), mark_edited())

    @router.post('/api/projects/bulk-trash/preview')
    def preview_bulk_trash(body: BulkCharacterTrashPreviewIn):
        return project_service.preview_bulk_trash(session_factory(), body.project_ids, body.folder_review, data_dir())

    @router.post('/api/projects/bulk-trash/apply')
    def apply_bulk_trash(body: BulkCharacterTrashApplyIn):
        return project_service.apply_bulk_trash(session_factory(), data_dir(), body)

    @router.post('/api/projects', status_code=201)
    def create_project(body: ProjectCreateIn):
        return project_service.create_project(session_factory(), data_dir(), mark_edited(), body)

    @router.put('/api/projects/{id}')
    def edit_project(id: str, body: ProjectIn):
        return project_service.edit_project(session_factory(), data_dir(), mark_edited(), id, body)

    @router.patch('/api/projects/{id}/name')
    def rename_project(id: str, body: ProjectNameIn):
        return project_service.rename_project(session_factory(), data_dir(), mark_edited(), id, body)

    @router.patch('/api/projects/{id}/instructions')
    def edit_project_instructions(id: str, body: ProjectInstructionsIn):
        return project_service.edit_project_instructions(session_factory(), data_dir(), mark_edited(), id, body)

    @router.post('/api/projects/{id}/duplicate', status_code=201)
    def duplicate_project(id: str, body: DuplicateProjectIn):
        return project_service.duplicate_project(session_factory(), data_dir(), mark_edited(), id, body)

    @router.delete('/api/projects/{id}')
    def trash_project(id: str):
        return project_service.trash_project(session_factory(), data_dir(), mark_edited(), require_no_linked_dependents(), id)

    @router.get('/api/projects/{id}/restore/source-chain/preview')
    def preview_source_chain(id: str):
        return linked_recovery.preview_source_chain(session_factory(), data_dir(), id)

    @router.get('/api/projects/{id}/restore/preview')
    def preview_recovery(id: str):
        return linked_recovery.preview_recovery(session_factory(), data_dir(), id)

    @router.post('/api/projects/{id}/restore/source-chain')
    def restore_source_chain(id: str, body: RestoreSourceChainIn):
        return linked_recovery.restore_source_chain(session_factory(), data_dir(), id, body)

    @router.post('/api/projects/{id}/restore/current-source')
    def restore_current_source(id: str, body: RestoreCurrentSourceIn):
        return linked_recovery.restore_from_current_source(session_factory(), data_dir(), id, body)

    @router.post('/api/projects/{id}/restore/snapshot')
    def restore_snapshot(id: str, body: RestoreSnapshotIn):
        return linked_recovery.restore_from_snapshot(session_factory(), data_dir(), id, body)

    @router.post('/api/projects/{id}/restore')
    def restore_project(id: str):
        return project_service.restore_project(session_factory(), data_dir(), mark_edited(), id)

    @router.post('/api/projects/{id}/open')
    def record_project_open(id: str):
        return project_service.record_project_open(session_factory(), data_dir(), mark_edited(), id)

    @router.patch('/api/projects/{id}/marker')
    def set_marker(id: str, body: CharacterMarkerIn):
        return project_service.set_marker(session_factory(), id, body)

    @router.patch('/api/projects/{id}/cover')
    def set_character_cover(id: str, body: CharacterCoverIn):
        return project_service.set_character_cover(session_factory(), data_dir(), mark_edited(), id, body)

    @router.get('/api/projects/{id}/cover-options')
    def character_cover_options(id: str):
        return project_service.character_cover_options(session_factory(), data_dir(), mark_edited(), id)

    @router.get('/api/projects/{id}')
    def project(id: str):
        return project_service.project(session_factory(), data_dir(), mark_edited(), id)

    return router
