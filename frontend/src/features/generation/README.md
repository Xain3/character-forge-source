# Generation features

The generation board, controls, details, history, run-all action, and version helpers live here, with their tests. Generation runs are persisted and processed by the backend worker; keep run state and transitions consistent with the API.

`useGenerationSync` subscribes to the [compact event stream](../../../../backend/app/routes/README.md) for the active project. It patches progress on running jobs only and delegates structural refreshes to the project lifecycle hook so navigation and unsaved instructions are respected.
