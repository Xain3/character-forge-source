"""Run submission, selection, cancellation, and revision operations."""
from copy import deepcopy

from fastapi import HTTPException

from .. import providers
from ..db import Record, records, serialize
from ..domain import assemble
from ..service import get, submit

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
        snap=deepcopy(original.body['snapshot']); a=get(s,body.asset_id,'asset')
        if a.body['role'] != 'output' or not (data_dir / 'assets' / a.body['path']).is_file():
            raise ValueError('This image is no longer available.')
        source = {'id':a.id,'role':'source','path':a.body['path']}
        snap['references']=[source] if body.request_only else [source] + [r for r in snap['references'] if r['role']!='source']
        snap['feedback']=body.feedback
        snap['prompt']=body.feedback if body.request_only else assemble(snap['instructions'],snap['project']['instructions'],snap['card']['prompt'],body.feedback)
        providers.validate(snap)
        main = s.get(Record, 'card-preview-' + original.body['card_id'])
        if main: s.delete(main)
        cleared = s.get(Record, 'cleared-preview-' + original.body['card_id'])
        if cleared:
            cleared.body = {**cleared.body, 'output_ids': [output for output in cleared.body['output_ids'] if output != a.id]}
        r=Record(kind='run',project_id=original.project_id,body={**original.body,'snapshot':snap,'status':'queued','message':'Revision queued','parent_run_id':None,'outputs':[],'selected':None,'preview':None,'revision_of':id,'source_asset_id':a.id,'worker_in_flight':False})
        s.add(r); s.flush(); return serialize(r)


