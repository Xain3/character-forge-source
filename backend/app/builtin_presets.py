"""Repository-owned preset history, updated only through guarded developer operations."""
from contextlib import contextmanager
from copy import deepcopy
from hashlib import sha256
import fcntl
import json
import os
import tempfile
from pathlib import Path
from fastapi import HTTPException
from .db import ROOT

PATH = ROOT / 'backend' / 'app' / 'builtin_presets.json'
LOCK = ROOT / 'backend' / 'app' / '.builtin-presets.lock'


def read():
    try:
        from .domain import PrimitivePresetIn, PresetResetProposal
        raw = PATH.read_bytes()
        data = json.loads(raw)
        if not isinstance(data, dict) or not isinstance(data.get('presets'), list): raise ValueError()
        seen = set()
        for item in data['presets']:
            if not isinstance(item, dict) or not isinstance(item.get('id'), str) or not item['id'].startswith('builtin:') or item['id'] in seen or not isinstance(item.get('archived'), bool): raise ValueError()
            key = item['id'][8:]
            if not key or key.startswith(('custom:', 'original:')) or '/' in key or any(ord(char) < 32 for char in key): raise ValueError()
            seen.add(item['id'])
            history = item.get('revisions')
            if not isinstance(history, list) or not history: raise ValueError()
            for number, version in enumerate(history, 1):
                if not isinstance(version, dict) or type(version.get('revision')) is not int or version['revision'] != number: raise ValueError()
                PrimitivePresetIn.model_validate(version['preset'])
                for proposal in version.get('reset_proposals', []): PresetResetProposal.model_validate(proposal)
        return data, sha256(raw).hexdigest()
    except (OSError, ValueError, UnicodeError, KeyError, TypeError) as exc:
        raise HTTPException(503, 'The built-in preset catalog is unavailable or invalid.') from exc


def available():
    return (ROOT / '.git').exists() and PATH.is_file() and os.access(PATH, os.W_OK) and os.access(PATH.parent, os.W_OK)


def items(include_archived=False):
    data, _ = read()
    return [deepcopy(item) for item in data['presets'] if include_archived or not item.get('archived')]


def find(id):
    result = next((item for item in items(True) if item['id'] == id), None)
    if result is None: raise HTTPException(404, 'Built-in preset not found.')
    return result


@contextmanager
def read_guard():
    # A writable checkout can be changed by another process during an update.
    # Coordinate with writers using the same stable lock file. Read-only
    # installations cannot run those writers and need no newly created file.
    if not LOCK.exists() and not available():
        yield
        return
    try:
        with LOCK.open('a' if available() else 'r') as lock:
            fcntl.flock(lock.fileno(), fcntl.LOCK_SH)
            yield
    except OSError as exc:
        raise HTTPException(503, 'The built-in preset catalog could not be locked for review.') from exc


@contextmanager
def edit(expected_hash, confirmed):
    if not confirmed: raise HTTPException(400, 'Confirm the built-in preset change before writing the catalog.')
    if not expected_hash: raise HTTPException(400, 'Reload the built-in catalog before changing it.')
    if not available(): raise HTTPException(409, 'The source checkout is unavailable or read-only; built-in presets cannot be changed here.')
    try:
        with LOCK.open('a') as lock:
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
            data, actual_hash = read()
            if expected_hash != actual_hash: raise HTTPException(409, 'The built-in catalog changed. Reload it before saving.')
            yield data
            raw = (json.dumps(data, ensure_ascii=False, indent=2) + '\n').encode()
            tmp = None
            try:
                with tempfile.NamedTemporaryFile(dir=PATH.parent, prefix='.builtin-presets-', delete=False) as out:
                    tmp = Path(out.name)
                    out.write(raw); out.flush(); os.fsync(out.fileno())
                os.chmod(tmp, PATH.stat().st_mode & 0o777)
                os.replace(tmp, PATH)
            finally:
                if tmp and tmp.exists(): tmp.unlink()
    except OSError as exc:
        raise HTTPException(409, 'The source checkout is unavailable or read-only; built-in presets cannot be changed here.') from exc
