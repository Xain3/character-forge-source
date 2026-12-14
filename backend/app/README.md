# Backend application

`main.py` assembles FastAPI, startup cleanup, middleware, and dependencies. HTTP endpoints live in [`routes/`](routes/README.md); feature operations live in [`services/`](services/README.md).

`domain.py` defines request models and validation; `db.py` defines persistence and data paths. `service.py` builds run snapshots and submits work, `worker.py` processes runs, and `providers.py` adapts generation providers. The remaining modules own configuration, model and preset catalogs, saved cards, preset updates, and image exports.

Within one submission, `SnapshotInputs` reuses settings, references, model metadata and workflows. Each run still stores an independent snapshot. `run_states` omits those snapshots for callers that only need run state.

The worker first checks for queued, waiting or blocked runs using the [status index](../migrations/versions/002_run_status.py). This read is advisory: the worker rechecks the queue under `BEGIN IMMEDIATE` before resolving dependencies and claiming a run. The single-worker process lock still applies.

Session and data paths are resolved at import time. Tests must isolate `DATA_DIR` before importing application modules and use the existing session overrides where appropriate. See [backend tests](../tests/README.md).
