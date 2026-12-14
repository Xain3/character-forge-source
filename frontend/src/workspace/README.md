# Workspace coordination

These modules coordinate workspace views, gallery search, filtering, startup behavior, and shared workspace types. Feature-specific views and helpers live under [`../features/`](../features/README.md); `Workspace.tsx` at the source root owns workspace orchestration. Tests for workspace behavior are colocated here.

`useWorkspaceCatalogs` loads and invalidates search catalogs. When filters need archived tags, it derives active saved cards and all tags from one archived-inclusive response.
