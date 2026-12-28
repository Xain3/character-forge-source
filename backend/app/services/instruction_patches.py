"""Reviewed instruction layers for linked characters."""
from copy import deepcopy
import hashlib
import json

from fastapi import HTTPException

from .. import linked_persistence as linked
from ..db import Record, records
from ..service import get


def library(deps):
    with deps.session_factory() as s:
        return [{'id': row.id, **row.body} for row in records(s, 'instruction_patch')]


def save(deps, body, patch_id=None):
    with deps.session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        if patch_id is None:
            row = Record(kind='instruction_patch')
            s.add(row)
            revision = 1
        else:
            row = get(s, patch_id, 'instruction_patch')
            if body.expected_revision != row.body['revision']:
                raise HTTPException(409, 'The patch changed. Reload it before saving.')
            revision = body.expected_revision + 1
        row.body = {'name': body.name.strip(), 'instructions': body.instructions, 'revision': revision}
        s.flush()
        return {'id': row.id, **row.body}


def review(deps, project_id, body, *, apply=False):
    try:
        with deps.session_factory.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE' if apply else 'BEGIN')
            project = get(s, project_id, 'project')
            state = deepcopy(linked._state(project))
            if state is None:
                raise linked.LinkedConflict('Character is not linked.')
            chain = linked._read_chain(s, project_id)
            current = linked.resolve_chain(s, project_id, chain)
            patches = linked.instruction_patches(s, body.patch_ids)
            node = chain[project_id]
            if body.mode == 'live':
                if patches:
                    state['instruction_patches'] = body.patch_ids
                else:
                    state.pop('instruction_patches', None)
                node['instruction_patches'] = patches
            else:
                state['fields']['instructions'] = {'mode': 'override', 'value': patches[-1]['instructions']}
                node['field_entries'] = state['fields']
            result = linked.resolve_chain(s, project_id, chain).resolved
            # Bind confirmation to both the exact selection and the source chain.
            review_data = [project_id, current.version, body.mode, patches]
            version = hashlib.sha256(json.dumps(review_data, sort_keys=True).encode()).hexdigest()
            if apply:
                if not body.confirmed:
                    raise HTTPException(400, 'Confirm the instruction patch review first.')
                if body.expected_version != version:
                    raise linked.LinkedConflict('The character or patches changed. Review them again.')
                updated = linked.replace_state(s, project_id, current.version, state)
                deps.mark_edited(s, project_id)
                return {'version': updated.version, 'instructions': updated.resolved.fields['instructions'],
                        'provenance': updated.resolved.provenance['fields']['instructions']}
            return {'version': version, 'patches': patches, 'mode': body.mode,
                    'before': current.resolved.fields['instructions'], 'after': result.fields['instructions'],
                    'provenance': result.provenance['fields']['instructions'],
                    'overlap': len(patches) > 1, 'local_override': 'instructions' in node['field_entries'],
                    'live_patch_ids': state.get('instruction_patches', [])}
    except linked.LinkedConflict as exc:
        raise HTTPException(409, str(exc)) from exc
