# Backend

The FastAPI application, database migrations, and integration tests live here.

- [`app/`](app/README.md) contains application code, including feature routes and services.
- [`migrations/`](migrations/README.md) contains the Alembic environment and schema revisions.
- [`tests/`](tests/README.md) exercises the API, worker, exports, and launcher.

From this directory, run `../.venv/bin/python -m pytest -q`. See the [project README](../README.md) for setup and running the application.
