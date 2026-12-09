# Database migrations

Alembic uses `env.py`, the configuration in [`../alembic.ini`](../alembic.ini), and revision scripts in [`versions/`](versions/README.md). From `backend/`, apply migrations with `../.venv/bin/python -m alembic upgrade head`.

Add a revision for schema changes rather than editing an existing database or rewriting applied migration history.
