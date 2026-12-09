# Backend application

`main.py` assembles FastAPI, startup cleanup, middleware, and dependencies. HTTP endpoints live in [`routes/`](routes/README.md); feature operations live in [`services/`](services/README.md).

`domain.py` defines request models and validation; `db.py` defines persistence and data paths. `service.py` builds run snapshots and submits work, `worker.py` processes runs, and `providers.py` adapts generation providers. The remaining modules own configuration, model and preset catalogs, saved cards, preset updates, and image exports.

Session and data paths are resolved at import time. Tests must isolate `DATA_DIR` before importing application modules and use the existing session overrides where appropriate. See [backend tests](../tests/README.md).
