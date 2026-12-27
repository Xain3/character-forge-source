"""Linked-character and reference operations."""
import logging
from ..reference_links import LINK, reference_row, remove_reference
from .assets import normalize_uploaded_image
from contextlib import nullcontext
from copy import deepcopy
from typing import Literal
from uuid import uuid4
from fastapi import HTTPException
from .. import character_variants, linked_lifecycle, linked_persistence, preset_updates, builtin_presets
from .. import saved_cards as library
from ..db import Record, records, serialize
from ..domain import CardIn, LinkedCardCreateIn, LinkedCardEditIn, ClearPreviewIn, IndependentVariantIn, LinkedDetachIn, LinkedItemVisibilityIn, LinkedFieldOperationIn, LinkedClearIn, GalleryDeleteApplyIn, GalleryDeletePreviewIn, MainImageIn, PresetUpdateIn, PreserveCardChoiceIn, PreserveReferenceChoiceIn, ProjectNameIn
from ..service import get, submit, validate_added_reference
from ..domain import ProjectField
from .dependencies import GalleryDependencies
from . import card_support, gallery_support, linked_support, preset_sources

def create_independent_variant(deps: GalleryDependencies, id: str, body: IndependentVariantIn):
    return character_variants.create_independent_variant(id, body, session_factory=deps.session_factory, data_dir=deps.data_dir)


def create_linked_variant(deps: GalleryDependencies, id: str, body: ProjectNameIn):
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            get(s, id, 'project')
            child = linked_persistence.create(s, id, body.name)
            if body.display_name:
                child.body = {**child.body, 'display_name': body.display_name}
            deps.mark_edited(s, child.id)
            return serialize(child)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def edit_linked_field(deps: GalleryDependencies, id: str, field: ProjectField, body: LinkedFieldOperationIn):
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            get(s, id, 'project')
            view = linked_persistence.update_field(s, id, body.expected_version, field, body.action, body.value)
            deps.mark_edited(s, id)
            return {'version': view.version, 'value': view.resolved.fields[field],
                    'provenance': view.resolved.provenance['fields'][field]}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def clear_linked_overrides(deps: GalleryDependencies, id: str, body: LinkedClearIn):
    if not body.confirmed:
        raise HTTPException(400, 'Confirm clearing overrides first.')
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            get(s, id, 'project')
            view = linked_persistence.clear_overrides(s, id, body.expected_version, confirmed=True)
            deps.mark_edited(s, id)
            return {'version': view.version}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def edit_linked_card_field(deps: GalleryDependencies, id: str, card_id: str, field: str, body: LinkedFieldOperationIn):
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            get(s, id, 'project')
            view = linked_persistence.update_card_field(s, id, body.expected_version, card_id,
                                                        field, body.action, body.value)
            deps.mark_edited(s, id)
            return {'version': view.version}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def detach_linked_card(deps: GalleryDependencies, id: str, card_id: str, body: LinkedDetachIn):
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            get(s, id, 'project')
            view = linked_lifecycle.detach_card(s, id, card_id, body.expected_version)
            return {'version': view.version, 'card_id': card_id}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def project_linked_dependents(deps: GalleryDependencies, id: str):
    with deps.session_factory() as s:
        s.connection().exec_driver_sql('BEGIN')
        get(s, id, 'project')
        return {'dependents': linked_support.linked_dependents(s, id)}


def project_linked_state(deps: GalleryDependencies, id: str):
    with deps.session_factory() as s:
        s.connection().exec_driver_sql('BEGIN')
        project = get(s, id, 'project')
        if project.body.get('variant', {}).get('mode') != 'linked':
            raise HTTPException(409, 'Character is not linked.')
        try:
            view = linked_persistence.read(s, id)
            projected, card_ids = linked_persistence.project_cards(s, id, view)
            return {'version': view.version, 'dependents': linked_support.linked_dependents(s, id),
                    'cards': [{'id': key, **body} for key, body in projected.resolved.cards.items()],
                    'card_ids': card_ids, 'fields': view.resolved.fields,
                    'instruction_patches': project.body['variant'].get('instruction_patches', []),
                    'references': [{'id': key, **body} for key, body in view.resolved.references.items()],
                    'provenance': view.resolved.provenance,
                    'hidden': {'cards': project.body['variant']['cards']['hidden'],
                               'references': project.body['variant']['references']['hidden']}}
        except linked_persistence.LinkedConflict as exc:
            raise HTTPException(409, str(exc)) from exc


def card_linked_dependents(deps: GalleryDependencies, project_id: str, id: str):
    with deps.session_factory() as s:
        s.connection().exec_driver_sql('BEGIN')
        card = get(s, id, 'card')
        if card.project_id != project_id: raise HTTPException(404, 'card not found')
        return {'dependents': linked_support.linked_dependents(s, card.project_id, id, 'card')}


def card_preservation_preview(deps: GalleryDependencies, project_id: str, id: str):
    with deps.session_factory() as s:
        s.connection().exec_driver_sql('BEGIN')
        card = get(s, id, 'card')
        if card.project_id != project_id: raise HTTPException(404, 'card not found')
        try:
            ids = [card.project_id, *linked_persistence.descendants(s, card.project_id)]
            views = {project_id: linked_persistence.read(s, project_id) for project_id in ids}
            versions = {project_id: views[project_id].version for project_id in ids}
            direct = [project_id for project_id in ids[1:]
                      if linked_persistence._state(get(s, project_id, 'project'))['parent_id'] == card.project_id]
            branches = []
            for child in direct:
                owners = [child, *linked_persistence.descendants(s, child)]
                branches.append({'id': child, 'name': get(s, child, 'project').body['name'],
                                 'visible': id in views[child].resolved.cards,
                                 'blockers': linked_lifecycle.card_branch_removal_blockers(s, id, owners, views)})
            return {'dependents': linked_support.linked_dependents(s, card.project_id, id, 'card'), 'versions': versions,
                    'branches': branches}
        except linked_persistence.LinkedConflict as exc:
            raise HTTPException(409, str(exc)) from exc


def preserve_and_remove_card(deps: GalleryDependencies, project_id: str, id: str, body: PreserveCardChoiceIn):
    if not body.confirmed:
        raise HTTPException(400, 'Confirm preserving and removing this card first.')
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            card = get(s, id, 'card')
            if card.project_id != project_id: raise HTTPException(404, 'card not found')
            return linked_lifecycle.preserve_and_remove_card(s, id, body.expected_versions, choices=body.choices)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def reference_linked_dependents(deps: GalleryDependencies, id: str):
    with deps.session_factory() as s:
        s.connection().exec_driver_sql('BEGIN')
        asset = reference_row(s, id)
        return {'dependents': linked_support.linked_dependents(s, asset.project_id, id, 'reference')}


def reference_preservation_preview(deps: GalleryDependencies, id: str):
    with deps.session_factory() as s:
        s.connection().exec_driver_sql('BEGIN')
        asset = reference_row(s, id)
        if asset.body.get('role') not in linked_persistence.REFERENCE_ROLES:
            raise HTTPException(409, 'The active reference is no longer available.')
        try:
            ids = [asset.project_id, *linked_persistence.descendants(s, asset.project_id)]
            versions = {project_id: linked_persistence.read(s, project_id).version for project_id in ids}
            direct = [project_id for project_id in ids[1:]
                      if linked_persistence._state(get(s, project_id, 'project'))['parent_id'] == asset.project_id]
            return {'dependents': linked_support.linked_dependents(s, asset.project_id, id, 'reference'), 'versions': versions,
                    'branches': [{'id': project_id, 'name': get(s, project_id, 'project').body['name'],
                                  'visible': id in linked_persistence.read(s, project_id).resolved.references}
                                 for project_id in direct]}
        except linked_persistence.LinkedConflict as exc:
            raise HTTPException(409, str(exc)) from exc


def project_reference_preview(deps: GalleryDependencies, id: str, asset_id: str, *, replacing=False):
    with deps.session_factory() as s:
        s.connection().exec_driver_sql('BEGIN')
        get(s, id, 'project')
        asset = reference_row(s, asset_id)
        if asset.body.get('role') not in linked_persistence.REFERENCE_ROLES:
            raise HTTPException(409, 'The active reference is no longer available.')
        try:
            owners = [id, *linked_persistence.descendants(s, id)]
            views = {owner: linked_persistence.read(s, owner) for owner in owners}
            if asset_id not in views[id].resolved.references:
                raise linked_persistence.LinkedConflict('The active reference is no longer available in this character.')
            direct = [owner for owner in owners[1:]
                      if linked_persistence._state(get(s, owner, 'project'))['parent_id'] == id]
            if replacing:
                origin_scope = linked_persistence.reference_card_origins(views[id].resolved)[asset_id]
                validate_added_reference(s, views[id].resolved, asset_id)
            branches = []
            for child in direct:
                branch = {'id': child, 'name': get(s, child, 'project').body['name'],
                          'visible': asset_id in views[child].resolved.references}
                branches.append(branch)
                if not replacing:
                    continue
                blockers = []
                for owner in [child, *linked_persistence.descendants(s, child)]:
                    view = views[owner]
                    projected, card_ids = linked_persistence.project_cards(s, owner, view)
                    candidate = projected.resolved
                    candidate.references.pop(asset_id, None)
                    replacement_card = card_ids.get(origin_scope) if origin_scope is not None else None
                    if origin_scope is None or replacement_card is not None:
                        candidate.references['__replacement_preview__'] = {
                            **asset.body,
                            'card_id': replacement_card,
                        }
                    try:
                        linked_persistence.validate_reference_limits(s, candidate)
                        validate_added_reference(s, candidate, '__replacement_preview__')
                    except ValueError:
                        blockers.append({'id': owner, 'name': get(s, owner, 'project').body['name']})
                branch['replacement_blockers'] = blockers
            return {'dependents': linked_support.linked_dependents(s, id, asset_id, 'reference'),
                    'versions': {owner: view.version for owner, view in views.items()}, 'branches': branches}
        except linked_persistence.LinkedConflict as exc:
            raise HTTPException(409, str(exc)) from exc


def remove_project_reference(deps: GalleryDependencies, id: str, asset_id: str, body: PreserveReferenceChoiceIn):
    if not body.confirmed or body.choices is None:
        raise HTTPException(400, 'Confirm the reference removal and branch choices first.')
    try:
        return linked_lifecycle.preserve_and_remove_reference(
            asset_id, body.expected_versions, choices=body.choices, session_factory=deps.session_factory,
            data_dir=deps.data_dir, target_project_id=id,
        )
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def preserve_and_remove_reference(deps: GalleryDependencies, id: str, body: PreserveReferenceChoiceIn):
    if not body.confirmed:
        raise HTTPException(400, 'Confirm preserving and removing this reference first.')
    try:
        return linked_lifecycle.preserve_and_remove_reference(id, body.expected_versions, choices=body.choices, session_factory=deps.session_factory, data_dir=deps.data_dir)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def detach_linked_project(deps: GalleryDependencies, id: str, body: LinkedDetachIn):
    try:
        return linked_lifecycle.detach(id, body.expected_version, session_factory=deps.session_factory, data_dir=deps.data_dir)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def set_linked_item_visibility(deps: GalleryDependencies, id: str, kind: Literal['cards', 'references'], body: LinkedItemVisibilityIn):
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            result = linked_persistence.set_item_hidden(s, id, body.expected_version, kind, body.origin_id, hidden=body.hidden)
            return {'version': result.version}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def create_linked_card(deps: GalleryDependencies, id: str, body: LinkedCardCreateIn):
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            project = get(s, id, 'project')
            if linked_persistence._state(project) is None:
                raise linked_persistence.LinkedConflict('Character is not linked.')
            view = linked_persistence.read(s, id)
            if view.version != body.expected_version:
                raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
            _, mapping = linked_persistence.project_cards(s, id, view)
            origins = {projected: origin for origin, projected in mapping.items()}
            data = body.model_dump(exclude={'expected_version'})
            preset_sources.validate_preset_source(s, data.get('preset_source'))
            parent = data.get('parent_id')
            if parent is not None:
                if parent not in origins:
                    raise linked_persistence.LinkedConflict('Choose a card in this character as the parent.')
                data['parent_id'] = origins[parent]
            card = Record(id=uuid4().hex, kind='card', project_id=id, body=data)
            s.add(card); s.flush()
            linked_support.validate_linked_descendants(s, id)
            deps.mark_edited(s, id)
            return {**serialize(card), 'parent_id': parent}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def edit_linked_local_card(deps: GalleryDependencies, id: str, card_id: str, body: LinkedCardEditIn):
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            project = get(s, id, 'project')
            if linked_persistence._state(project) is None:
                raise linked_persistence.LinkedConflict('Character is not linked.')
            if body.saved_revision is not None or body.base_version is not None:
                cards, _, origins, state = linked_support.linked_batch_selection(s, project, [card_id], body.expected_version)
                current = next(card for card in cards if card.id == card_id)
                if body.base_version is not None: library.check_card(current, body.base_version)
                data = body.model_dump(exclude={'expected_version', 'base_version', 'saved_revision'})
                source = deepcopy(current.body.get('saved_source'))
                trusted = None
                if body.saved_revision is not None:
                    if not source: raise ValueError('This card has no saved source.')
                    saved = get(s, source['saved_card_id'], 'saved_card')
                    trusted = library.revision(saved, body.saved_revision)['card']
                    source['revision'] = body.saved_revision
                preset_sources.retain_preset_source(data, current.body, trusted)
                linked_support.linked_apply_content(s, project, state, origins, current, data)
                if source != current.body.get('saved_source'):
                    linked_support.linked_batch_set(s, project, state, origins, current, 'saved_source', source)
                linked_support.linked_batch_finish(deps.mark_edited, s, project, state)
                return {'id': card_id, 'version': linked_persistence.read(s, id).version}
            view = linked_persistence.read(s, id)
            if view.version != body.expected_version:
                raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
            _, mapping = linked_persistence.project_cards(s, id, view)
            origins = {projected: origin for origin, projected in mapping.items()}
            row = s.get(Record, card_id)
            if not row or row.kind != 'card' or row.project_id != id:
                view = linked_persistence.update_inherited_card(s, id, body.expected_version, card_id,
                                                                body.model_dump(exclude={'expected_version', 'base_version', 'saved_revision'}))
                deps.mark_edited(s, id)
                return {'id': card_id, 'version': view.version}
            data = body.model_dump(exclude={'expected_version', 'base_version', 'saved_revision'})
            parent = data.get('parent_id')
            if parent is not None:
                if parent not in origins:
                    raise linked_persistence.LinkedConflict('Choose a card in this character as the parent.')
                data['parent_id'] = origins[parent]
            preset_sources.retain_preset_source(data, row.body)
            for key in ('saved_source', 'provenance'):
                if key in row.body: data[key] = deepcopy(row.body[key])
            row.body = data
            linked_support.validate_linked_descendants(s, id)
            deps.mark_edited(s, id)
            return {**serialize(row), 'parent_id': parent, 'version': linked_persistence.read(s, id).version}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def clear_project_card_preview(deps: GalleryDependencies, id: str, card_id: str, body: ClearPreviewIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        linked_support.require_project_card(s, id, card_id)
        outputs = {output for run in records(s, 'run', id) if run.body['card_id'] == card_id
                   for output in run.body.get('outputs', [])}
        if not set(body.output_ids).issubset(outputs):
            raise ValueError('The card images have changed. Reopen the image and try again.')
        row = s.get(Record, 'cleared-preview-' + card_id)
        hidden = set(row.body['output_ids']) if row else set()
        data = {'card_id': card_id, 'output_ids': sorted(hidden | set(body.output_ids))}
        if row: row.body = data
        else: s.add(Record(id='cleared-preview-' + card_id, kind='cleared_preview', project_id=id, body=data))
        main = s.get(Record, 'card-preview-' + card_id)
        if main: s.delete(main)
        deps.mark_edited(s, id)
    return {'ok': True}


def set_project_card_main_image(deps: GalleryDependencies, id: str, card_id: str, body: MainImageIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        linked_support.require_project_card(s, id, card_id)
        asset = get(s, body.asset_id, 'asset')
        if not asset.body.get('run_id'):
            raise ValueError('Choose an available image from this card.')
        run = get(s, asset.body['run_id'], 'run')
        if asset.project_id != id or run.body['card_id'] != card_id or asset.id not in run.body['outputs']:
            raise ValueError('Choose an available image from this card.')
        if asset.body['role'] != 'output' or not (deps.data_dir / 'assets' / asset.body['path']).is_file():
            raise ValueError('This image is no longer available.')
        row = s.get(Record, 'card-preview-' + card_id)
        data = {'card_id': card_id, 'asset_id': asset.id}
        if row: row.body = data
        else: s.add(Record(id='card-preview-' + card_id, kind='card_preview', project_id=id, body=data))
        deps.mark_edited(s, id)
    return {'ok': True}


def generate_project_card_from_scratch(deps: GalleryDependencies, id: str, card_id: str):
    with deps.session_factory() as s:
        return submit(s, id, [card_id], new_series=True)


def remove_linked_local_card(deps: GalleryDependencies, id: str, card_id: str, body: LinkedDetachIn):
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            project = get(s, id, 'project')
            if linked_persistence._state(project) is None:
                raise linked_persistence.LinkedConflict('Character is not linked.')
            if linked_persistence.read(s, id).version != body.expected_version:
                raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
            card = s.get(Record, card_id)
            if card is None or card.kind != 'card' or card.project_id != id:
                raise linked_persistence.LinkedConflict('Hide inherited cards instead of deleting them.')
            card_support.archive_card(s, card)
            s.flush()
            linked_support.validate_linked_descendants(s, id)
            deps.mark_edited(s, id)
            return {'version': linked_persistence.read(s, id).version}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def preview_linked_preset_update(deps: GalleryDependencies, id: str, card_id: str):
    with deps.session_factory() as s:
        s.connection().exec_driver_sql('BEGIN')
        project = get(s, id, 'project')
        if linked_persistence._state(project) is None: raise HTTPException(409, 'Character is not linked.')
        try:
            view = linked_persistence.read(s, id)
            projected, _ = linked_persistence.project_cards(s, id, view)
        except linked_persistence.LinkedConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        card = projected.resolved.cards.get(card_id)
        if card is None: raise HTTPException(404, 'Card not found in this character.')
        return {**preset_updates.review(s, card), 'base_version': view.version, 'title': card['title']}


def apply_linked_preset_update(deps: GalleryDependencies, id: str, card_id: str, body: PresetUpdateIn):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        project = get(s, id, 'project')
        if linked_persistence._state(project) is None: raise HTTPException(409, 'Character is not linked.')
        cards, _, origins, state = linked_support.linked_batch_selection(s, project, [card_id], body.base_version)
        card = next(card for card in cards if card.id == card_id)
        source = card.body.get('preset_source') or {}
        guard = builtin_presets.read_guard() if source.get('preset_id', '').startswith('builtin:') else nullcontext()
        with guard:
            updated = preset_updates.apply(s, card.body, body.target_revision, body.selected, body.confirm_resets, body.preset_version)
            data = CardIn.model_validate({key: updated[key] for key in CardIn.model_fields if key in updated}).model_dump()
            linked_support.linked_apply_content(s, project, state, origins, card, data)
            linked_support.linked_batch_finish(deps.mark_edited, s, project, state)
            version = linked_persistence.read(s, id).version
            s.commit()
            return {'id': card_id, 'version': version}


def remove_linked_local_reference(deps: GalleryDependencies, id: str, asset_id: str, body: LinkedDetachIn):
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            project = get(s, id, 'project')
            if linked_persistence._state(project) is None:
                raise linked_persistence.LinkedConflict('Character is not linked.')
            if linked_persistence.read(s, id).version != body.expected_version:
                raise linked_persistence.LinkedConflict('Linked character changed. Reload and try again.')
            asset = s.get(Record, asset_id)
            if asset is None or asset.kind not in ('asset', LINK) or asset.project_id != id or asset.body.get('role') not in linked_persistence.REFERENCE_ROLES:
                raise linked_persistence.LinkedConflict('Hide inherited references instead of removing them.')
            linked_support.require_no_linked_dependents(s, id, asset_id, 'reference')
            remove_reference(s, asset)
            s.flush()
            linked_persistence.read(s, id)
            deps.mark_edited(s, id)
            return {'version': linked_persistence.read(s, id).version}
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def preview_selected_gallery_delete(deps: GalleryDependencies, id: str, body: GalleryDeletePreviewIn):
    try:
        with deps.session_factory() as s:
            s.connection().exec_driver_sql('BEGIN')
            return gallery_support.preview_gallery_delete(deps, s, id, body.asset_ids, body.folder_review)
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc


def apply_selected_gallery_delete(deps: GalleryDependencies, id: str, body: GalleryDeleteApplyIn):
    if not body.confirmed:
        raise HTTPException(400, 'Confirm the reviewed image deletion first.')
    created_files = []
    cleanup_needed = False
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            _, view, items, _ = gallery_support.reviewed_gallery_delete_context(deps, s, id, body.asset_ids, body.folder_review)
            if body.folder_review is not None and not body.folder_review.expected_version:
                raise linked_persistence.LinkedConflict('Folder memberships changed. Review your choices again.')
            child_ids = linked_persistence.descendants(s, id)
            owners = [id, *child_ids]
            views = {owner: view if owner == id else linked_persistence.read(s, owner) for owner in owners}
            if set(body.expected_versions) != set(owners) or any(
                views[owner].version != body.expected_versions[owner] for owner in owners
            ):
                raise linked_persistence.LinkedConflict('Linked dependencies changed. Review them again.')
            references = [item for item in items if item.body.get('role') == 'source']
            reference_ids = {item.id for item in references}
            if set(body.choices) != reference_ids:
                raise linked_persistence.LinkedConflict('Linked dependencies changed. Review them again.')
            other_items = [item for item in items if item.id not in reference_ids]
            gallery_support.validate_reference_asset_deletion(deps.data_dir, s, id, references, body.asset_ids)
            deps.delete_gallery_assets(s, id, other_items, additional_deleting=body.asset_ids)
            if references:
                linked_lifecycle.preserve_and_remove_references(
                    [item.id for item in references], body.expected_versions, body.choices,
                    session_factory=deps.session_factory, data_dir=deps.data_dir, target_project_id=id, session=s,
                    created_files=created_files,
                )
                for item in references:
                    if item.project_id == id:
                        item.body = {**item.body, 'role': 'deleted', 'folder_cleanup_pending': True}
                        for preview in records(s, 'card_preview', id):
                            if preview.body.get('asset_id') == item.id:
                                s.delete(preview)
                deps.mark_edited(s, id)
            deleting = set(body.asset_ids)
            for folder in deps.scoped_folders(s, 'gallery_folder', id):
                folder.body = {**folder.body, 'item_ids': [item_id for item_id in folder.body.get('item_ids', []) if item_id not in deleting]}
            if body.folder_review is not None:
                s.delete(deps.folder_by_id(s, 'gallery_folder', id, body.folder_review.folder_id))
            cleanup_needed = bool(other_items or any(item.project_id == id for item in references))
    except linked_persistence.LinkedConflict as exc:
        for path in created_files:
            path.unlink(missing_ok=True)
        raise HTTPException(409, str(exc)) from exc
    except Exception:
        for path in created_files:
            path.unlink(missing_ok=True)
        raise
    if cleanup_needed:
        try:
            deps.cleanup_deleted_folder_assets()
        except Exception:
            logging.getLogger(__name__).exception('Could not clean up deleted gallery images')
    return {'ok': True}




def replace_reference(deps: GalleryDependencies, id, asset_id, body, data, filename):
    image = normalize_uploaded_image(data)
    try:
        return linked_lifecycle.preserve_and_remove_reference(
            asset_id, body.expected_versions, choices=body.choices, session_factory=deps.session_factory, data_dir=deps.data_dir,
            target_project_id=id, replacement_image=image, replacement_name=filename,
        )
    except linked_persistence.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc
