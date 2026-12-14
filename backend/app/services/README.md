# Feature services

These modules hold application and persistence operations grouped by feature, including assets, cards, folders, projects, presets, runs, settings, templates, workflows, and developer samples. `linked_operations.py` handles linked characters and preservation; the `*_support.py` modules and `preset_sources.py` provide shared operations used by multiple features. HTTP routers are in [`../routes/`](../routes/README.md).

The application supplies session factories and runtime overrides at request time. [`dependencies.py`](dependencies.py) groups these as `EditDependencies` and `GalleryDependencies` for services that need them. Import stateless helpers directly from their owning modules. Keep transactions, SQLite locking, file cleanup, and worker coordination with the operations that own them. Run submission and snapshot construction also use [`../service.py`](../service.py).

`runs.py` owns history visibility changes and the project-scoped reads used by the event stream. Clearing history hides completed, failed, cancelled, and interrupted runs without deleting them; visibility changes must continue to notify stream clients.
