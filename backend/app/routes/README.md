# HTTP routes

These modules define feature-specific FastAPI routers. Route functions validate HTTP inputs, obtain request-scoped dependencies, and construct responses; corresponding application operations are in [`../services/`](../services/README.md). `events.py` owns the server-sent event stream; `linked.py` handles linked characters and preservation operations.

The event router formats run updates and heartbeats; it obtains project validation and run/history-visibility snapshots from the run service. Changes to visibility trigger a fresh run event even when the run records themselves are unchanged.

`main.py` registers each router and supplies session, data-directory, and shared-operation providers. Resolve providers when handling requests so the isolated test configuration remains effective. Preserve route methods, paths, response behavior, and error handling when changing endpoints.
