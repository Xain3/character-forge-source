# Linked bulk preservation: implementation plan

Status: the gallery-reference workstream was implemented in PR #112 on top of
PR #110. Bulk character trash is implemented by PR #118. The sections below
retain the original design plan; see linked-variants-design.md for current
behavior and limitations.

## Goal and scope

Allow a user to delete multiple gallery references, or delete the contents of
a gallery folder, in one reviewed operation even when linked descendants depend
on those references. The user must be able to preserve each affected branch's
resolved image or remove it where safe, then apply the reviewed deletion as one
atomic change.

The first implementation should cover gallery assets with reference roles
(`source`, `style`, `character`, and `frame`) and the existing gallery
multi-select delete and folder-content delete actions. It should leave unrelated
gallery outputs under current deletion rules.

Bulk trashing characters with linked descendants is a separate lifecycle
workstream specified at the end of this document. It is not part of the first
reference-preservation implementation: it changes character availability and
the linked graph, and needs its own review choices and transaction contract.

## User flow

1. The user selects images and starts bulk delete, or chooses which items in a
   gallery folder to delete versus retain.
2. The client requests an impact preview using the selected asset IDs and, for
   folder deletion, the folder ID plus the user's delete/retain selection.
3. The review lists each reference to be removed, its role, the direct linked
   branches affected, and descendants that would be affected through each
   branch. For each direct branch offer **Keep this reference** (preserve the
   currently resolved bytes locally) or **Remove it**. Make preservation the
   default. Branch choices are independent for every reference.
4. Explain disabled choices with the character name and the effective role
   limit or invalid state. Choices that exceed a role limit are not silently
   changed. If a valid review cannot be offered, keep the current blocking
   behavior and show the reason.
5. On confirmation, submit the exact asset set, folder membership versions,
   dependency versions, and the per-reference/per-branch choices. A stale
   review returns a conflict and asks the user to preview again.
6. On success, clear selection, refresh the gallery and folder state, and show
   the completed action. On failure, retain the selection and show the error so
   the user can revise it.

## API contract

Add project-scoped preview and apply endpoints for gallery deletion. The apply
request should include:

- unique asset IDs and a version for the selected gallery/folder membership;
- a version map covering the project that owns each source reference and every
  linked descendant included in the preview;
- explicit confirmation and a choice for each reference/direct-child branch;
- for folder deletion, the reviewed member and shared-membership sets and the
  delete/retain partition already used by the current endpoint.

The preview response should group by removed reference, then by direct child
branch. Each branch includes its visible state, descendant names, relevant
reference-limit blockers, and the version map needed for optimistic concurrency.
Do not expose filesystem paths or make the client construct preservation IDs.

## Transaction and persistence model

Refactor the reference lifecycle operation into a transaction-scoped helper
that accepts an existing SQLAlchemy session. Keep the current one-reference
routes as wrappers around that helper. The bulk apply route must:

1. acquire `BEGIN IMMEDIATE`;
2. re-read the selected assets, folder membership and all linked chains;
3. compare every submitted version and choice against the recomputed preview;
4. validate the complete set of resulting effective references and role limits
   before destructive mutations;
5. copy preserved files to unique `project-copy-*` paths and keep a rollback
   cleanup list;
6. remap hidden/override identities and historical frame links using the
   existing per-reference preservation rules;
7. archive or delete selected gallery references and update folder memberships;
8. validate every affected descendant, then commit once.

Any copy, validation, or database failure must roll back all records and remove
all files created by the request. Existing run snapshots and their referenced
bytes remain unchanged. Duplicate IDs, references outside the project, changed
folder membership, unavailable or trashed descendants, stale choices, and
invalid final reference limits must fail closed with no partial deletion.

When a branch has multiple selected references of the same role, validate the
whole resulting set rather than each removal independently. This permits
replacing several same-role references in one operation without transiently
exceeding a limit, while still rejecting any final state that exceeds the
existing limits.

## Frontend integration

Replace the immediate `window.confirm` path for selected gallery deletion with
an accessible review dialog when any selected source reference has linked
dependents. Reuse the language and interaction patterns from
`ReferencePreservationDialog`, while extending it to a list of references and
branch choices. Keep the existing simple confirmation for selections with no
linked dependencies.

The folder-content delete dialog should submit its current delete/retain split
to the same preview. If linked references are present, continue into the
preservation review and show which folder images will remain assigned after the
operation. Cancel at any stage without changing folder membership, asset state,
or the selection. Lock controls while applying; focus the dialog on open and
return focus to its trigger on close; support keyboard navigation and narrow
screens. Add localization for all labels, states, blocker explanations and
errors.

## Delivery stages

1. **Transaction refactor:** extract a session-scoped, one-reference helper;
   keep existing APIs working and add rollback tests.
2. **Preview API:** compute multi-reference impacts, direct branch choices,
   role-limit blockers and version tokens without mutation.
3. **Atomic apply API:** apply multiple choices and gallery/folder deletion in
   a single immediate transaction with file cleanup on failure.
4. **Multi-select UI:** add the accessible reference review to gallery batch
   deletion and retain the simple path for unaffected selections.
5. **Folder UI:** connect folder delete/retain choices to the same review and
   ensure other folder memberships are updated only after successful apply.
6. **Verification and docs:** add API and component tests, exercise desktop and
   mobile flows, update screenshots and PR description, then run backend and
   frontend suites, build, lint and format checks.

## Acceptance tests

- Several source/style/character/frame references can be reviewed and removed
  together with independent branch choices, including multi-level descendants.
- Preserve keeps the exact prior bytes and active reference in the chosen branch;
  remove lets descendants inherit the post-delete state. Unselected branches
  follow their own choices.
- Same-role multi-delete validates the final effective reference set, including
  local references and masks in descendants.
- Folder delete/retain membership and gallery batch deletion update atomically;
  other folder memberships lose only successfully deleted IDs.
- A stale source/descendant version, changed folder members, duplicate/foreign
  asset ID, trashed descendant, invalid choice, reference-limit violation, or
  image-copy/database failure leaves all assets, folders, masks, run snapshots,
  and files unchanged.
- Concurrent competing submissions allow at most one reviewed operation to
  succeed; the loser receives a conflict and leaves no orphan files.
- Existing single-reference removal/replacement behavior and independent
  characters remain unchanged.
- UI tests cover defaults, independent choices, blockers, stale errors,
  cancellation, pending state, keyboard access, and retention of selection on
  failure; desktop/mobile screenshots show the review clearly.

## Follow-up workstream: bulk trash of linked characters

This section records the design for the separate project/folder lifecycle
feature implemented by PR #118. The gallery-reference workstream was delivered
separately in PR #112.

### Goal and invariants

Allow users to trash a selected set of characters without leaving surviving
linked descendants attached to unavailable ancestors or silently discarding
their resolved work.

The preview must classify the selected trash set, its linked descendants, and
the **surviving boundary characters**: descendants that are not selected but
whose direct parent would be trashed. A surviving boundary character must be
explicitly detached and materialized from its current resolved state before its
parent is trashed, or the operation must be cancelled. There is no implicit
reparenting to an unrelated ancestor. Descendants below a surviving boundary
character stay linked to it and continue resolving through it.

Trashed descendants must be included in the graph/version review because they
may later be restored. The operation must preserve their stored parent
relationships and must not orphan or silently rewrite them. If an ancestor is trashed, restore it before restoring a linked descendant;
restoration rejects an unavailable source and never silently detaches work.

Character names, folder membership, and selected states can change between
preview and confirmation, so the apply step must validate the exact graph and
folder versions. A failed detach or file copy must leave all selected characters
and descendants unchanged.

### Review flow

1. Start from the character multi-select or a folder action that selects
   characters to trash. Preview the exact selected IDs and folder membership.
2. Show each selected character, its linked descendants, and every surviving
   boundary character that would otherwise lose its live parent.
3. For each surviving boundary character, default to **Detach and keep current
   state**. Explain that this materializes its resolved settings, cards, and
   active references as local data; show reference-copy and descendant counts.
   Allow cancelling the entire operation. Do not offer a choice that deletes
   or overwrites the surviving character's work.
4. Clearly show selected descendants that are already trashed and any restore
   implications. Block preview/apply when the graph contains a missing or
   cyclic source, an unavailable required reference, or a stale/invalid child
   state; identify the character that needs repair.
5. Confirm once with the complete trash set and all boundary detach choices.
   On success, refresh the character library, folders, trash view, and active
   workspace state. On failure, keep the selection and show a recoverable error.

### Preview/apply contract

Add project-scoped preview and apply endpoints for character trash. The preview
should return:

- the exact selected set and folder membership token;
- the linked descendant closure, including trashed descendants, with stable
  character IDs and graph versions;
- the surviving boundary characters and the resolved values/items that would
  be materialized (summaries only; never filesystem paths);
- per-boundary blockers and copy counts, plus the confirmation token for the
  reviewed result.

The apply request should submit the selected IDs, folder/version token,
dependency graph versions, and an explicit detach choice for each surviving
boundary character. It must not accept client-constructed resolved documents or
preservation IDs.

### Transaction and rollback

The apply route must:

1. acquire `BEGIN IMMEDIATE` and recompute the descendant closure and boundary
   set from current records;
2. reject stale versions, changed folder membership, duplicate/foreign IDs,
   missing or cyclic sources, and any unreviewed boundary character;
3. resolve each boundary character's settings, cards, references, and stable
   identities inside the transaction, then validate the resulting graph and
   effective reference limits;
4. copy required reference bytes to unique project-owned paths and keep a
   cleanup list for every created file;
5. materialize each boundary character as independent/local state while
   preserving stable card IDs, run history, generated outputs, local folders,
   and descendants linked beneath that character;
6. trash the selected characters and update folder membership only after every
   detach has validated;
7. commit once; on any error roll back all record changes and remove every
   file created by the attempt.

Do not trash selected records until all required boundary detachments have
succeeded. Re-resolve and validate inside the write transaction; preview tokens
are advisory and cannot substitute for validation.

### Delivery stages

1. **Graph preview:** define the character trash closure, boundary set, blockers,
   and version tokens; add read-only preview tests.
2. **Detach semantics:** document and test materialization of resolved settings,
   cards, references, stable identities, and nested descendants for one boundary
   character.
3. **Atomic service operation:** extract session-scoped detach/trash helpers and
   add rollback and stale-version tests, including copied-file cleanup.
4. **API and UI:** add project-scoped preview/apply routes, multi-select review,
   folder integration, confirmation, and recoverable error states.
5. **Restore and compatibility:** verify trash/restore combinations, unavailable
   source-first restoration, old independent variants, and existing
   single-character protections.
6. **Verification and rollout:** add backend/frontend acceptance coverage,
   exercise desktop and mobile layouts, capture screenshots, update docs, and
   run the relevant suites and build/lint/format checks.

### Acceptance tests

- Trashing a parent with a live unselected child requires reviewed detachment of
  that child; the child and its resolved state remain usable afterward.
- Trashing an entire selected chain preserves internal parent links for trash
  and restore; descendants outside the selected set are explicitly detached at
  the correct boundary.
- A surviving boundary character keeps resolved empty/false/null values,
  inherited card order and edges, active references and bytes, and stable local
  card identities; its descendants continue to resolve through it.
- Trashed descendants are included in version checks; a stale graph, changed
  folder membership, missing/cyclic parent, invalid reference limit, file-copy
  failure, or database failure leaves all records and files unchanged.
- Restore combinations require the source to be available and never silently
  delete or reparent descendants.
- Cancel, stale preview, validation errors, and apply failures retain the
  selection and make no partial folder or trash changes.
- Existing single-character trash protection and independent-variant behavior
  remain unchanged.
- UI tests cover boundary choices, blockers, pending/error behavior, keyboard
  access, cancellation, and desktop/mobile review states.
