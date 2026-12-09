# Migration revisions

Alembic revision scripts in this directory describe schema changes in order. `001_initial.py` creates the initial schema. Add a new revision for subsequent changes and verify upgrades against an isolated database; do not rewrite applied revisions.
