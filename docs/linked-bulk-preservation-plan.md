# Linked bulk preservation: implementation plan

Status: planning document, stacked on `codex/linked-variants` (PR #110).
This proposal extends the existing single-reference preservation and
replacement workflows. It does not claim bulk preservation is implemented.

## Goal and scope

Allow a user to delete multiple gallery references, or delete the contents of
a gallery folder, in one reviewed operation even when linked descendants depend
on those references. The user must be able to preserve each affected branch's
resolved image or remove it where safe, then apply the reviewed deletion as one
atomic change.

The first implementation should cover gallery assets with reference roles
(`source`, `style`, `character`, and `frame`) and the existing gallery
multi-select delete and folder-content delete actions. It should leave unrelated
gallery outputs under current deletion rules. Trashing several characters
inside a character folder is a separate lifecycle operation: it must not be
folded into this work unless the full character and descendant preservation
semantics are designed and tested.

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
