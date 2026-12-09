# Development and runtime scripts

`studio.py` supervises migrations, the API, and optionally the worker; `stop_studio.py` stops this checkout's processes. `run_test.py` dispatches backend and frontend tests. The remaining scripts support worktree setup, port assignment, and startup checks.

Prefer the root `make` targets when they cover a task; see the [project README](../../README.md) and [repository guidance](../../AGENTS.md) for usage.
