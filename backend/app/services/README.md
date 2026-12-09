# Feature services

These modules hold application and persistence operations grouped by feature, including assets, cards, folders, projects, presets, runs, settings, templates, workflows, and developer samples. `linked_operations.py` handles linked characters and preservation; the `*_support.py` modules and `preset_sources.py` provide shared operations used by multiple features. HTTP routers are in [`../routes/`](../routes/README.md).

Session factories and other dependencies are supplied by the application. Keep transactions, SQLite locking, file cleanup, and worker coordination with the operations that own them; preserve existing behavior and test isolation when moving code. Run submission and snapshot construction also use [`../service.py`](../service.py).

`runs.py` owns history visibility changes and the project-scoped reads used by the event stream. Clearing history hides completed, failed, cancelled, and interrupted runs without deleting them; visibility changes must continue to notify stream clients.
