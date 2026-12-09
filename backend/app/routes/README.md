# HTTP routes

These modules define feature-specific FastAPI routers. Route functions validate HTTP inputs, obtain request-scoped dependencies, and construct responses; corresponding application operations are in [`../services/`](../services/README.md). `events.py` owns the server-sent event stream; `linked.py` handles linked characters and preservation operations.

`main.py` registers each router and supplies session, data-directory, and shared-operation providers. Resolve providers when handling requests so the isolated test configuration remains effective. Preserve route methods, paths, response behavior, and error handling when changing endpoints.
