# Frontend source structure

The source tree groups code primarily by responsibility, then by application area.
`main.tsx` starts the application; `Workspace.tsx` coordinates the workspace and
its feature views. Application-wide tests also live at this level.

| Folder | Purpose |
| --- | --- |
| `features/assets/` | Image viewing, search, tagging, usage and image export. |
| `features/cards/` | Card editing, selection, saved cards, layouts and presets. |
| `features/generation/` | The generation board, controls, history, run actions and version helpers. |
| `features/projects/` | Character and folder navigation, project lifecycle and project export. |
| `features/providers/` | The standalone advanced provider setup page (`frontend/provider-setup.html`). |
| `features/settings/` | Studio, model, language, theme, workflow and developer settings. |
| `workspace/` | Workspace-level views, search and filtering, and coordination helpers shared across areas. |
| `shared/` | Reusable controls, icons, API access and utilities used across features. |
| `i18n/` | Interface and diagnostic localization setup and helpers. |
| `locales/` | Translation catalogs; see [locales/README.md](locales/README.md) for catalog conventions. |
| `locales/en/` | English interface and diagnostic fallback catalogs. |
| `styles/` | Global stylesheets, including feature-specific rules, shared patterns and theme tokens. Styles are not scoped to the importing component. |

Tests usually sit beside the modules or feature they exercise. Cross-feature
integration tests may live with the workspace or at the source root.

## Choosing a home for new code

- Start with the responsibility and owner: put a feature's views, state and
  helpers together in its existing area. Use `workspace/` for coordination
  between areas and `shared/` for code that is broadly reusable across them.
  A module used by another feature does not automatically need to move to
  `shared/` if it still has a clear feature owner.
- Add a folder when a distinct, cohesive responsibility or application area
  has enough related code to benefit from a boundary. Nest an area under
  `features/` when it represents a separate product capability; use a subfolder
  inside an existing area when it clarifies a cohesive part of that area.
  Avoid creating folders solely to reduce file counts or group files by type.
- Keep state and side effects with their owner, and pass data and actions across
  boundaries explicitly. Keep entry and cross-feature orchestration at the
  source root or in workspace modules, as appropriate.
- Put new styles in `styles/` under the current global CSS convention. Preserve
  import order when moving styles: selectors are global and their cascade can
  depend on that order. Document any change to the styling convention in the
  [design report](../../docs/design-report.md).
- Update this guide and the [project guidelines](../../AGENTS.md) when a new
  boundary changes the organization. Update imports, documentation links,
  path-specific tooling and tests when moving files.
