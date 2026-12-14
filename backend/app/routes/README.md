# HTTP routes

These modules define feature-specific FastAPI routers. Route functions validate HTTP inputs, obtain request-scoped dependencies, and construct responses; corresponding application operations are in [`../services/`](../services/README.md). `events.py` owns the server-sent event stream; `linked.py` handles linked characters and preservation operations.

`GET /api/events/{project_id}` sends full run arrays by default. With `?compact=true`, the first event and changes to run structure or history visibility send `[]` to request a refresh. Progress-only events send `{"progress":[...]}` with running IDs, messages and available percentage and preview fields, not saved generation inputs. Unchanged polls send a heartbeat comment in either mode. If the project disappears while connected, the stream sends `[]` and ends.

`main.py` registers each router and supplies session, data-directory, and shared-operation providers. Resolve providers when handling requests so the isolated test configuration remains effective. Preserve route methods, paths, response behavior, and error handling when changing endpoints.
