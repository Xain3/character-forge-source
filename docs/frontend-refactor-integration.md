# Frontend responsibility boundaries and integration notes

This note describes the direction of the frontend refactor in [#101](https://github.com/Xain3/character-forge-source/pull/101) and its stacked follow-ups [#102](https://github.com/Xain3/character-forge-source/pull/102)–[#105](https://github.com/Xain3/character-forge-source/pull/105), and identifies where concurrent work may need reconciliation. It is an integration guide, not a claim that those changes are already on `main`. PR states, bases, and diffs can change; recheck them before merging.

## Direction

`main.tsx` initializes the app. `Workspace.tsx` coordinates the shell, shared state and cross-feature actions; feature components and helpers own cohesive presentation or behavior. The aim is to make ownership and data flow easier to follow, not to move a large component wholesale or enforce a line limit. Cross-feature operations remain coordinated at a shared boundary. Keep async navigation, request invalidation, pending instruction saves, error handling, focus restoration, and selection semantics intact when moving code.

The stack currently introduces:

- `api.ts`, `workspaceTypes.ts`, `workspaceCatalog.ts`, and `workspaceSearchResults.ts` for API access, shared shapes, labels, and search-result construction.
- `useProjectLifecycle.ts` for project opening, refresh and instruction-save coordination; `useCardDraft.ts` and `CardEditor.tsx` for card drafting and editing.
- `GenerationBoard.tsx`, `WorkspaceGallery.tsx`, `GenerationHistory.tsx`, `StudioSettingsForm.tsx`, `WorkflowEditor.tsx`, and `TokenEditor.tsx` for feature views. `selectedCardExport.ts` prepares selected-card image downloads; export settings coordination still partly lives in the workspace.

These are still ordinary global styles. Keep shared tokens, base controls and theme rules central. Component extraction does not scope CSS; preserve stylesheet order, selectors, responsive behavior and user-supplied theme overrides when moving or lazy-loading styles. The board extraction explicitly retains earlier CSS import order.

## Concurrent PRs: integration checkpoints

This inventory reflects the PRs and stack membership reviewed on 7 December 2026. A PR's current comparison can contain changes inherited from its base; inspect its actual head and base and reconcile the feature's final behavior, rather than copying all cumulative changes blindly. All integration points below are anticipated from the diffs, not completed merges or proven conflicts.

### Stack 95: shared image tagging

- [#77](https://github.com/Xain3/character-forge-source/pull/77) adds a shared image-tag catalog, tag assignment and search. Its `main.tsx` changes predate this refactor. Integrate tag state and cross-section coordination in `Workspace.tsx`; place gallery-specific controls and image rendering in `WorkspaceGallery.tsx`, shared asset fields in `workspaceTypes.ts`, and cross-section result construction in `workspaceSearchResults.ts` where applicable. Keep image tags distinct from card tags and preserve finished-image copy semantics.
- [#81](https://github.com/Xain3/character-forge-source/pull/81), based on #77, integrates tagging into the existing gallery. Reconcile its gallery edits against `WorkspaceGallery.tsx` and `FolderBrowser.tsx`, retaining name search, membership and gallery availability when the tag catalog fails. Its own description reports a conflict with later #77 follow-up changes; resolve that independently of this refactor.

### Stack 100: integrated gallery and bulk actions

- [#99](https://github.com/Xain3/character-forge-source/pull/99) integrates shared image tagging and workspace search against `main`. It overlaps functionally with work in #77/#81: compare the chosen integration path and final behavior before combining them; do not assume both should be applied unchanged. Move cross-section filtering and results to the appropriate workspace/search boundaries and gallery controls to `WorkspaceGallery.tsx`.
- [#89](https://github.com/Xain3/character-forge-source/pull/89), based on #99's branch, adds gallery bulk deletion and export. Reconcile the gallery actions and selection with `WorkspaceGallery.tsx`, `FolderBrowser.tsx`, and the image export modules. Preserve stale-refresh protection after deletion, hidden selections, and the difference between gallery-image export and `selectedCardExport.ts` (generation-card images). Review its backend endpoints and tests separately.
- [#88](https://github.com/Xain3/character-forge-source/pull/88), based on #89's branch, changes folder layout and visible-image selection. Apply folder mechanics in `FolderBrowser.tsx` and gallery-specific wiring in `WorkspaceGallery.tsx`; select/deselect visible images must not clear hidden selections. Recheck desktop and mobile layouts and shared CSS cascade.

### Other PRs

- [#78](https://github.com/Xain3/character-forge-source/pull/78) adds independent character variants. Its character action in the old `main.tsx` belongs at the workspace/lifecycle boundary alongside existing duplication and navigation. Preserve the discard-layout guard, instruction saves before navigation, and request guards; coordinate its library and backend changes with the refactored types. Linked variants are explicitly remaining work in that PR, not provided by this refactor.
- [#91](https://github.com/Xain3/character-forge-source/pull/91), based on #89's branch, adapts navigation and toolbars for narrow layouts. Map shell/navigation changes to `Workspace.tsx`, generation-board controls to `GenerationBoard.tsx`, and gallery controls to `WorkspaceGallery.tsx`/`FolderBrowser.tsx` as appropriate. Reconcile CSS and markup together, and verify scrolling, focus, selection and toolbar layout at desktop and mobile widths. #91 and #88 are separate follow-ups to #89; neither is automatically a prerequisite for the other.
- [#93](https://github.com/Xain3/character-forge-source/pull/93), based on #99's branch, lazy-loads optional modules and changes chunking. Reapply lazy boundaries to the modules' new locations and preserve loading/error fallbacks and feature state. Check CSS load order and shared styles as well as output chunks; the existing static board stylesheet imports intentionally preserve cascade order. Its comparison also includes inherited tag/search work, so distinguish that foundation from lazy-loading changes.

## Integration and verification

Choose the feature integration path and merge order deliberately, then update each dependent branch against its actual base. Do not silently retarget or merge stacks as part of this refactor. Resolve old `main.tsx` edits by responsibility and check that changes to shared types, search, localization, API errors, and callbacks are retained. Update the design report when rendered patterns change.

Run the frontend build, lint, formatting and full tests on the resulting combined branch; run relevant backend tests for tag, variant and bulk endpoint changes. Add or retain regression coverage for in-flight project navigation and instruction saves, gallery selection across filtering, deleted assets and stale refreshes, tag-catalog failure, export, and lazy-loading failures where affected. Exercise populated gallery, card controls and responsive navigation at desktop and mobile widths, including keyboard focus and both themes when affected. Prior isolated checks on individual PRs do not validate their eventual combination.
