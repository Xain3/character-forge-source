"""Write-only API keys for custom providers, bound to one destination.

Keys live outside the Studio database so they never reach records, snapshots,
project exports or logs. The file is readable only by the backend user.
"""
import json
import os
import tempfile
import threading

from . import db

FILENAME = 'provider_credentials.json'
_lock = threading.Lock()


def _read():
    try:
        return json.loads((db.DATA / FILENAME).read_text(encoding='utf-8'))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        raise RuntimeError('The provider credential file cannot be read.') from None


def _write(data):
    try:
        _replace_file(data)
    except OSError:
        raise ValueError('Could not save credentials. Check the data directory permissions and free space.') from None


def _replace_file(data):
    # mkstemp creates the file with mode 0600 before any key is written.
    handle, path = tempfile.mkstemp(dir=db.DATA, prefix='.credentials-')
    try:
        with os.fdopen(handle, 'w', encoding='utf-8') as stream:
            json.dump(data, stream)
        os.replace(path, db.DATA / FILENAME)
    finally:
        if os.path.exists(path):
            os.unlink(path)


def get(provider_id, destination):
    entry = _read().get(provider_id)
    return entry['key'] if entry and entry.get('destination') == destination else None


def set_key(provider_id, destination, key):
    with _lock:
        _write({**_read(), provider_id: {'destination': destination, 'key': key}})


def delete(provider_id):
    with _lock:
        data = _read()
        if data.pop(provider_id, None) is not None:
            _write(data)
