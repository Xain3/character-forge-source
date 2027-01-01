"""Single worker. Exclusive process lock prevents duplicate claims and recovery."""
import fcntl
import io
import time
from copy import deepcopy
from uuid import uuid4
from PIL import Image
from .db import Session, Record, DATA, records, pending_runs
from .service import refresh_dependencies
from . import custom_providers, providers
from .config import load_config

def change(id, **fields):
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        row = s.get(Record, id)
        if row.body['status'] == 'cancelled': return
        row.body = {**row.body, **fields}

def tick():
    with Session() as s:
        if pending_runs(s).with_entities(Record.id).order_by(None).first() is None:
            return False
    with Session() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        candidates = pending_runs(s).all()
        refresh_dependencies(s, candidates)
        row = next((r for r in candidates if r.body['status'] == 'queued'
                    and (project := s.get(Record, r.project_id, populate_existing=True))
                    and not project.body.get('trashed_at')), None)
        if not row:
            s.commit()
            return False
        id, snap = row.id, deepcopy(row.body['snapshot'])
        row.body = {**row.body, 'status': 'running', 'message': 'Starting generation', 'worker_in_flight': True}; s.commit()
    def cancelled():
        with Session() as s: return s.get(Record, id).body['status'] == 'cancelled'
    def progress(message, percent, preview=None):
        fields = {'message': message, 'percent': percent}
        if preview:
            try:
                path = id + '-preview.png'
                Image.open(io.BytesIO(preview)).convert('RGBA').save(DATA / 'assets' / path)
                fields['preview'] = path
                fields['preview_version'] = time.time()
            except Exception: pass
        change(id, **fields)
    try:
        # The API process may have changed custom providers since the last run.
        custom_providers.sync_registry(Session)
        images = providers.generate(snap, progress, cancelled)
        if cancelled(): return True
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            r = s.get(Record, id)
            if r.body['status'] == 'cancelled': return True
            outputs = []
            for data in images:
                aid = uuid4().hex; path = aid + '.png'
                Image.open(io.BytesIO(data)).convert('RGBA').save(DATA / 'assets' / path)
                a = Record(id=aid, kind='asset', project_id=r.project_id, body={'path': path, 'role': 'output', 'name': r.body['title'], 'run_id': id})
                s.add(a); outputs.append(aid)
            if not outputs: raise providers.ProviderError('Provider returned no images.')
            r.body = {**r.body, 'status': 'completed', 'message': 'Choose a result to continue' if len(outputs)>1 else 'Complete', 'outputs': outputs, 'selected': outputs[0] if len(outputs)==1 else None}
    except providers.Cancelled:
        change(id, status='cancelled', message='Cancelled')
    except Exception as e:
        message = str(e) if isinstance(e, (providers.ProviderError, ValueError)) else f'{type(e).__name__}: generation failed. Check backend connectivity and configuration.'
        change(id, status='failed', message=message)
    finally:
        with Session.begin() as s:
            s.connection().exec_driver_sql('BEGIN IMMEDIATE')
            r = s.get(Record, id)
            if r:
                r.body = {**r.body, 'worker_in_flight': False}
    return True

def recover():
    with Session.begin() as s:
        s.connection().exec_driver_sql('BEGIN IMMEDIATE')
        for r in records(s, 'run'):
            if r.body['status'] == 'running':
                r.body = {**r.body, 'status': 'interrupted', 'message': 'Worker restarted. Retry explicitly.', 'worker_in_flight': False}
            elif r.body.get('worker_in_flight'):
                r.body = {**r.body, 'worker_in_flight': False}

def main():
    load_config()
    with open(DATA / 'worker.lock', 'w') as lock:
        try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError: raise SystemExit('Another worker is already running.')
        recover()
        while True:
            if not tick(): time.sleep(0.7)
if __name__ == '__main__': main()
