"""Run submission, selection, cancellation, and revision operations."""

from fastapi import HTTPException

from ..db import Record, records, run_states, serialize
from ..domain import project_prompt
from ..model_resolution import provider_inventory
from ..service import assign_generated_parameters, get, submit, settings
from .revision_models import revision_snapshot, replace_revision_target, review_version, validate_edit

def ensure_event_project(session_factory, project_id):
    with session_factory() as s:
        get(s, project_id, 'project')


def event_snapshot(session_factory, project_id):
    with session_factory() as s:
        get(s, project_id, 'project')
        return (
            [serialize(row) for row in records(s, 'run', project_id)],
            [serialize(row) for row in records(s, 'history_visibility', project_id)],
        )


def event_changes(session_factory, project_id):
    """Separate running progress from changes requiring an authoritative reload."""
    with session_factory() as s:
        s.connection().exec_driver_sql('BEGIN')
        get(s, project_id, 'project')
        structure = run_states(s, project_id)
        progress = []
        for key, state in structure.items():
            if state.get('status') == 'running':
                fields = ('message', 'percent', 'preview', 'preview_version')
                progress.append({'id': key, **{k: state.pop(k) for k in fields if k in state}})
        visibility = [row.body for row in records(s, 'history_visibility', project_id)]
        return (structure, visibility), progress


def history_visibility(session_factory, id, action, body):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        get(s, id, 'project')
        runs = run_states(s, id)
        requested = set(body.run_ids)
        if not requested.issubset(runs):
            raise HTTPException(404, 'Run not found in project')
        rows = records(s, 'history_visibility', id)
        row = rows[0] if rows else Record(kind='history_visibility', project_id=id, body={})
        cleared = set(row.body.get('run_ids', []))
        if action == 'clear':
            cleared.update(run_id for run_id in requested if runs[run_id].get('status') in
                           {'completed', 'failed', 'cancelled', 'interrupted'})
        else:
            cleared.difference_update(requested)
        row.body = {'run_ids': sorted(cleared)}
        if not rows: s.add(row)
    return {'cleared_run_ids': sorted(cleared)}

def run(session_factory, data_dir, mark_edited, id: str, body):
    with session_factory() as s: return submit(s,id,body.card_ids,body.pipeline,body.missing_only)


def preview(session_factory, data_dir, mark_edited, id: str):
    with session_factory() as s:
        r=get(s,id,'run')
        if not r.body.get('preview'): raise HTTPException(404, 'No preview available')
        return data_dir/'assets'/r.body['preview']


def cancel(session_factory, data_dir, mark_edited, id: str):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r=get(s,id,'run')
        if r.body['status'] not in ['queued','waiting','blocked','running']: raise ValueError('Run is no longer active')
        r.body={**r.body,'status':'cancelled','message':'Cancelled locally; active remote work may continue.'}
    return {'ok':True}


def retry(session_factory, data_dir, mark_edited, id: str):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r=get(s,id,'run')
        if r.body['status'] not in ['failed','cancelled','interrupted']: raise ValueError('Only failed, cancelled, or interrupted runs can be retried')
        if r.body.get('worker_in_flight'): raise ValueError('Wait for the local worker to finish cancelling this run.')
        if r.body.get('parent_run_id'):
            parent = get(s, r.body['parent_run_id'], 'run')
            if parent.body.get('status') == 'completed' and not parent.body.get('selected') and not parent.body.get('outputs'):
                raise HTTPException(409, 'The parent generation has no remaining results. Create a new pipeline to continue.')
        r.body={**r.body,'status':'waiting' if r.body.get('parent_run_id') else 'queued','message':'Retry queued'}
    return {'ok':True}


def select(session_factory, data_dir, mark_edited, id: str, asset_id: str):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        r=get(s,id,'run')
        if asset_id not in r.body['outputs']: raise ValueError('Image is not an output of this run')
        if r.body.get('selected') and r.body['selected'] != asset_id:
            if any(x.body.get('parent_run_id')==id and x.body['status'] not in ['waiting','blocked'] for x in records(s,'run',r.project_id)):
                raise ValueError('Dependent runs already started. Create a new pipeline to use a different selection.')
        if r.body.get('selected') != asset_id: mark_edited(s, r.project_id)
        r.body={**r.body,'selected':asset_id,'message':'Result selected'}
    return {'ok':True}


def revise(session_factory, data_dir, mark_edited, id: str, body):
    with session_factory.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        original=get(s,id,'run')
        if body.asset_id not in original.body['outputs']: raise ValueError('Choose an output of this run')
        a = get(s, body.asset_id, 'asset')
        if a.body['role'] != 'output' or not (data_dir / 'assets' / a.body['path']).is_file():
            raise ValueError('This image is no longer available.')
        source = {'id': a.id, 'role': 'source', 'path': a.body['path']}
        snap = revision_snapshot(s, original, source, body.request_only)
        snap['feedback']=body.feedback
        snap['prompt']=body.feedback if body.request_only else project_prompt(snap['instructions'],snap['project'],snap['card']['prompt'],body.feedback)
        if body.replacement:
            config = settings(s)
            replace_revision_target(s, snap, body.replacement, config=config,
                                    inventory=provider_inventory(s, studio_settings=config))
        if body.review_version and body.review_version != review_version(id, snap, body.request_only):
            raise HTTPException(409, 'The edit destination or inputs changed. Review the edit again.')
        validate_edit(original, snap, require_credentials=bool(body.review_version or body.replacement))
        assign_generated_parameters(snap)
        main = s.get(Record, 'card-preview-' + original.body['card_id'])
        if main: s.delete(main)
        cleared = s.get(Record, 'cleared-preview-' + original.body['card_id'])
        if cleared:
            cleared.body = {**cleared.body, 'output_ids': [output for output in cleared.body['output_ids'] if output != a.id]}
        r=Record(kind='run',project_id=original.project_id,body={**original.body,'snapshot':snap,'status':'queued','message':'Revision queued','parent_run_id':None,'outputs':[],'selected':None,'preview':None,'revision_of':id,'source_asset_id':a.id,'worker_in_flight':False})
        r.body.pop('origin', None)
        r.body.pop('active_run_ids_at_upload', None)
        s.add(r); s.flush(); return serialize(r)


