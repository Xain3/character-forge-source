# Backend tests

These pytest tests cover API and project lifecycle behavior, saved cards, image tags and exports, configuration, worker interactions, and launcher scripts. Run them from `backend/` with `../.venv/bin/python -m pytest -q`, or pass a test file or `-k` expression to narrow a run.

Application paths and engines are resolved during import. Set `DATA_DIR` to an isolated temporary directory before importing app modules; fixtures that need their own database or assets replace the relevant session factories and data paths. Tests do not call live generation providers.
