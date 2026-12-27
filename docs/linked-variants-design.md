# Linked character variants: persistence and resolution design

Status: independent variants are implemented in PR #78, linked variants in
PR #110, and reviewed bulk gallery and folder reference deletion in PR #112.
Current limitations are listed below.

## Identity and storage

An independent variant remains a complete, separately owned copy; its family
link is informational and never participates in resolution. A linked variant
has exactly one live source character, which can itself be linked. New links
may only target an existing, non-trashed character. A traversal must reject a
cycle or an unavailable source with a recoverable conflict, rather than silently
using stale material or falling back to defaults. Names, runs, output images,
cover selection, folder membership and edit/open timestamps remain local.

Store an explicit versioned linked-variant document with the character. It
contains the source ID, local field entries, inherited-card edits and masks, and
reference edits and masks. Field entries carry a mode (`override` or `frozen`)
and a value; membership, not truthiness, determines whether an entry exists.
Thus empty strings, empty lists, false, zero and null are real values. Freezing
atomically resolves and records the current value; reset removes the entry.
Clearing all entries requires an explicit confirmation and a version check.

Cards need stable identity across generations of a variant tree. Each inherited
card has a stable origin key and a distinct character-local card ID so that
runs, pipeline edges and card actions cannot accidentally target the source.
Local cards have their own origin keys. Card field entries and hidden masks are
keyed by origin, not list position or title. A detached card becomes locally
owned while retaining its local identity and resolved fields and edges. A hidden
card is excluded from the effective graph; reject a hide that would leave a
visible edge pointing to it unless the user also resolves that dependency.
Local cards and overrides must never be discarded when their origin disappears.

Reference inheritance uses stable origin identity, including role and ordering.
Active source, character, style and composition references are resolved, subject to existing
role limits; frame references must also be accounted for where used. A local
reference or mask is distinct from an inherited reference. Preserving one must
retain accessible image bytes, not just an ID or a path whose owner may later be
purged. Files created as part of preservation need rollback cleanup and startup
recovery consistent with existing project-copy cleanup. Archived and generated
images are not inherited as active references.

The existing JSON `Record` schema can hold versioned metadata without changing
columns, but any introduced persistent record kinds or indexes require an
Alembic migration and an explicit compatibility/backfill plan. Existing projects
and independent variants must continue to behave unchanged. Persist only local
intent and stable identity mappings, not a mutable cached effective document as
source of truth.

## Resolution and writes

Resolve from oldest available ancestor to leaf within a consistent database
transaction. At each level apply inherited values, then ordered live instruction
patches, then that character's local entries. Resolve card membership and
edges and reference membership before validating the complete effective graph
and provider/reference limits. Return provenance and mode with effective values
so the interface can distinguish inherited, overridden and frozen fields.

All mutating routes, including existing card, template, reference upload,
archive, gallery bulk deletion and project duplication routes, must either use
the same resolver and local mutation rules or reject operations they cannot
safely perform. Editing an inherited field creates an explicit local override;
unchanged fields stay inherited. Optimistic versions must cover both local
intent and the resolved source chain, so a save based on stale inherited values
fails with a conflict and leaves the draft available for review. Serialize
writes with SQLite's existing `BEGIN IMMEDIATE` convention. Re-resolve and
validate inside the write transaction, not just at preview time. A stale
confirmation of a destructive operation must fail and require a new preview.

## Removal and detachment

Before a source card or active reference is removed or replaced, enumerate the
affected descendants and their local dependencies. Offer an explicit choice to
preserve each affected resolved item as local at the appropriate boundary; do
not drop overrides, local cards, graph edges or reference files. Perform the
chosen preservation and removal atomically, and validate every resulting graph.
Include implicit removals such as replacing a singleton reference and bulk or
folder deletion. If preservation fails, leave the original state unchanged.

A character with live linked children cannot be trashed or permanently removed.
Detaching a linked child resolves its complete current state and materializes
owned cards and references in one transaction, retaining the child's stable
card identities. Its descendants remain linked to that child and continue to
resolve through it. A failure to copy an image, validate a graph or commit the
database must leave the child linked and remove temporary copies. Repeated
requests should either succeed idempotently or report the current state clearly.
Trashed or missing ancestors discovered in old or corrupt data are reported as
conflicts; they are never implicitly detached or repaired by deleting work.

## Runs and interface

Submission resolves settings, the effective card graph and active references
under the same write transaction as run creation. Each run stores a deep,
immutable snapshot of the resolved values and reference paths, including the
relevant graph and provenance. Retain the referenced bytes for the lifetime of
the run even after a source reference is removed or its owner is purged. The
worker reads the snapshot, never the current inheritance tree. Pipeline outputs
may replace the designated source reference as already supported, without
re-resolving other fields.

The character library offers independent and linked creation explicitly and
shows the family and direct dependents. Editing controls identify inheritance
and field provenance, offer override, freeze and reset, and confirm clearing all
overrides. Card and reference removal dialogs identify affected descendants and
preservation choices. Detachment explains the result and failures remain visible
without discarding drafts. All controls use existing localization, keyboard and
responsive design conventions.

## Verification

Exercise multi-level propagation and independent isolation; empty overrides,
freeze, reset and confirmed clearing; graph and reference masks, local work,
replacement and removal; detachment with descendants; cycles, missing and
trashed sources; stale writes and failed file copies; reload and migrations;
and immutable submitted snapshots. Test API transactions and failure rollback,
frontend accessible controls and errors, and desktop/mobile flows. Run the
backend and frontend suites, build, lint and formatting checks, and capture the
repository-required PR screenshots.

## Persistence adapter implemented so far

The internal `linked_persistence` adapter stores schema version 1 inside the
project's `variant` JSON object. Its sparse `fields`, `cards` and `references`
entries hold local field intent and item masks; locally owned cards and active
reference assets remain ordinary project records. Origin keys currently use the
owning record IDs. The adapter loads the chain from SQLite and hashes its
relevant records for optimistic concurrency. Mutation callers must hold a
`BEGIN IMMEDIATE` transaction. Replacement validates the effective card graph
and all linked descendants in a savepoint, so an invalid edit rolls back even if
the caller catches the error. The dedicated clear operation requires explicit
confirmation and clears field entries while retaining item masks and local
items. Existing databases need no migration for this additive JSON document.

Family previews build the child map once and share loaded ancestor layers
within a single read pass. Each character's version still covers only its own
ordered chain. A write checks the complete reviewed family under the lock and
uses fresh layers after mutation; no resolved state is cached across passes.
Migration `004` indexes `(kind, project_id, created)` for ordered local reads.

Bulk trash and recovery review tokens bind the selection, affected branches,
source layers, relevant shared inputs, snapshots, tags and folders. Changes
to unrelated histories no longer require a new review. Apply still rebuilds
the review under the write lock and checks required files before committing.

Both reference preview routes use the same branch review. Only the legacy
single-reference operation defaults omitted choices to preservation. Gallery
deletion accepts source assets, not link assignments, and checks saved inputs
across all characters by image ID and file path. Physical cleanup repeats
these checks after commit, including other assets retaining the same path.

The HTTP API exposes linked creation, resolved project reads, versioned field
overrides, local card and reference operations, visibility, detachment, and
project-scoped generation. The workspace uses these routes for linked editing,
generation, and inheritance controls.

## Lifecycle and snapshots implemented

Trashing a linked character captures its resolved linked state, owned history,
references, image bytes, and related tags in a verified recovery snapshot.
Trash recovery previews the source chain and the captured snapshot. The user can
restore the chain or materialize the captured state as an independent character
while keeping its own descendants linked. Snapshot restoration restores the
captured files and history, and asks whether deleted image tags should be
recreated, mapped to a same-name tag, or omitted. Locally uploaded references
and gallery links follow the independently owned card IDs, including cards
preserved in the archive. Submitted run snapshots do not change.
When no valid snapshot exists,
the UI can offer explicit recovery from the current source values. All choices
are checked against a write-locked version of the records and folder state.

Linked project, card and reference dependency endpoints report descendants.
Trashing a source character with linked children is blocked until each child is
detached. Item visibility operations retain overridden values while hidden and
use the chain version to reject stale requests. Source-card removal and active
reference removal have reviewed preserve-or-remove choices per direct child
branch; preserved content is materialized locally and descendants remain linked.
Reference replacement uses the same branch review, with role-limit blockers and
atomic replacement. Source-card removal blocks a branch when local edits, frozen
fields, or active or archived card connections would be lost. Bulk gallery and
folder deletion affecting linked references uses a reviewed per-reference,
per-branch preservation flow (PR #112).

Detachment resolves the child inside an immediate transaction, copies inherited
reference bytes, materializes cards and rewrites descendant layer identities and
edges. Inherited card IDs are projected deterministically per character, and the
detached character keeps those IDs. A failed operation rolls back the database
and removes copied files. Detachment migrates descendant run and preview associations while leaving
submitted snapshots unchanged. A hidden inherited card with local overrides or
frozen fields is resolved against its immediate source and materialized as an
archived local card, preserving its hidden state and projected identity. Its
parent identity and descendant history associations are remapped together with
visible cards. The user can later restore it from the archive. A collision or
invalid resolved card fails the whole operation rather than discarding edits.

Project-level run submission now resolves linked fields, the card graph and
active references in the same transaction, saving the resolved graph and values
in the run snapshot. Per-character projected card IDs keep generated runs from
being attributed to the source. Project-scoped card generation and linked card editing routes use projected IDs.
Legacy unscoped card routes that cannot safely resolve linked card identities
continue to reject linked writes; project-scoped linked routes cover the current
workspace workflows. Existing run snapshots keep their reference paths, and
gallery deletion checks all saved snapshots before removing an image file.
Single-card detachment is available through the linked API.

## Shared instruction patches (#76, backend increment)

The library owns named instruction text. A linked character owns its ordered
list of live patch IDs and its optional local instruction entry. Applying a
patch never changes the library or the parent. This increment has no patch UI,
card mappings, card settings, reference changes or patch deletion.

- `GET /api/instruction-patches` lists the library. `POST` creates an entry
  with `name` and `instructions`. `PUT /api/instruction-patches/{patch_id}`
  replaces both fields and requires the current integer `expected_revision`.
  Stale edits return 409. Empty instructions intentionally clear the text.
- `POST /api/projects/{id}/instruction-patches/preview` takes `mode` (`live`
  or `copy`) and ordered, distinct `patch_ids`. The result includes the
  before/after text, winning provenance, selected revisions, overlap flag,
  resulting local override status, live IDs and a review `version`. All selected
  patches target the same field, so the last wins when more than one is selected.
- `POST /api/projects/{id}/instruction-patches/apply` takes the same selection,
  `confirmed: true` and the review token as `expected_version`. The transaction
  rechecks the selection, revisions and character chain under the write lock.
  Reorder, mode or content changes require another review (409).
- Live mode replaces the entire live list, including reordering or clearing it
  with `[]`. It never replaces a local override or freeze. Copy mode requires
  at least one ID and writes the winning text as a local override, replacing
  any previous local entry without changing the live list. Resetting the field
  reveals the current live winner, or the inherited value if there is none.
- `GET /api/projects/{id}/linked-state` exposes local `instruction_patches` IDs.
  A winning live field has `mode: patch`, the applying character's `owner`
  and `patch_id`. Descendants inherit that result until they supply another
  layer. Editing the library changes live reads and chain versions, not prior
  generation snapshots, copied overrides or independently materialized text.
  Independent snapshot recovery uses the captured instructions.

Migration `003` recognizes shared `instruction_patch` records in the existing
JSON table. No backfill is needed: missing `variant.instruction_patches` means
no live layers. Downgrade refuses to discard or strand patch data.

## Source and reference safeguards

### Ownership policy

- A character owns its local cards and assignments. Inheriting a card or a
  reference does not transfer ownership: edits stay in the descendant's layer,
  and removing an inherited assignment masks it without changing its owner.
- A gallery reference link owns the assignment, not the image. Unlinking never
  deletes backing bytes. Other live links and saved run snapshots can still
  protect those bytes from gallery deletion.
- Preserving a reference during source removal or replacement makes a copy in
  each selected direct branch and remaps deeper descendants to that copy.
  Retained inputs keep their relative order; removing an input closes the gap
  in numbered slots. New assignments follow normal inheritance order. Archived
  copies kept for image history do not occupy generation slots.
- Adding, replacing, or submitting references checks current model or workflow
  support. Removing an existing assignment, or keeping it in a preserved branch,
  does not require the model to support it. Generation can still reject that
  branch until its model or inputs change.
- Archiving keeps a card's assignments for restoration. Permanent deletion
  releases only that owner's scoped assignments. Detachment and independent
  recovery remap live associations without rewriting submitted run snapshots.

### Reviewed changes

Trashed linked children still block removal or trashing of their source. Restore
the child before detaching it; restoration fails if the chain is unavailable or
invalid. Uploads and reference unmasking validate effective singleton and
character-reference limits across descendants in the write transaction, and a
failed upload removes its newly written file. Developer-sample removal checks
linked dependencies and retains files referenced by surviving assets or run
snapshots. Direct source card edits and saved-card draft edits are checked against
descendant graphs. Linked instruction edits use versioned field controls; legacy
unscoped mutations that bypass inheritance are rejected.

Reference preservation copies the removed reference into selected direct linked
children, remaps descendants and keeps the links. A preview supplies versions
for the source and every descendant; explicit confirmation and matching versions
are required, and file-copy failure rolls back the operation. Trashed descendants
must be restored before this operation. The user chooses whether to preserve or
remove the reference separately for each direct child branch. Inherited frames
used by image history are copied as archived assets when necessary, including
when they are hidden or the branch removes the active reference. Image metadata
is remapped during preservation or detachment. Hidden card overrides are saved
in the archive during detachment. Linked creation and core workspace controls
are available.

Replacing an active reference is a single reviewed operation, including when
the reference is inherited. A concurrent replacement review is covered by a
two-request test: only one submission may commit; the stale contender conflicts
without leaving an extra replacement file. The preview captures chain
versions and identifies each direct branch. Preservation dialogs show persistent
character markers with accessible descriptions so matching names do not obscure
which branch receives a choice. A branch can retain its current reference or inherit the
replacement; retaining it copies visible bytes locally and masks the new item,
while a branch that already hides the reference stays hidden. A branch cannot
inherit the replacement if doing so would exceed its effective reference limits;
the preview identifies the affected descendants. The write transaction rechecks
versions, choices and all reference limits, preserves historical frame links,
then writes the replacement and changes masks atomically. Failed copies, invalid
images, stale reviews or invalid descendant states leave the original intact and
remove any newly created files. Existing generation snapshots remain unchanged.

## Linked HTTP API

`POST /api/projects/{id}/linked-variants` creates a linked child. The normal
project detail response resolves description, personality, instructions, projected cards and active
references and includes `linked_version`, field provenance and card origins.
Projects with children include `linked_dependents` summaries, including
trashed descendants. Linked projects with masks include `linked_hidden` card
and reference IDs and labels from the parent layer, including gallery links.
The workspace uses these summaries and the current or just-saved version
instead of fetching the parent project or a second full graph.
`GET /api/projects/{id}/linked-state` also reports the effective graph,
reference origins and hidden items. Linked edits use the returned version:

- `POST .../linked-fields/{field}` and `POST .../linked-cards/{card}/fields/{field}`
  take an `action` of `override`, `freeze` or `reset`; override requires `value`,
  which may be empty when valid for that field.
- `POST .../linked-overrides/clear` requires `confirmed: true`.
- `POST .../linked-cards` creates a local card; `PUT .../linked-cards/{card}`
  edits one; `POST .../linked-cards/{card}/remove` archives one. A projected
  inherited card can instead be detached at `POST .../linked-cards/{card}/detach`.
- `POST .../linked-items/{cards|references}/visibility` hides or restores an
  inherited origin. Linked reference uploads include `expected_version` as a
  multipart field; local references are removed with `POST
  .../linked-references/{asset}/remove`.
- Project-scoped generation, preview clearing and main-image routes accept
  projected card IDs. Project export uses the effective card graph. Independent
  variant creation copies a linked source's resolved state and remains separate.

Standard duplication copies the resolved cards and optionally the active
references into an independent character. Saved cards and card sets can be
added as local cards to a linked character. Batch actions resolve the selected
graph and check its version under a write lock. Tags, export options and saved
library links become sparse child overrides for inherited cards; locally owned
cards are updated in place. Saved-card revisions remain shared library entries;
the initiating card's new link propagates to descendants that inherit it. A batch removal hides inherited
cards and archives local cards, validates all descendants, and rolls back if it
would invalidate their work. Clearing all overrides also clears local saved-card
links on inherited cards, without deleting their library entries. Legacy
unscoped card mutations that cannot safely operate on linked cards still reject
them with a conflict. Single-card and character detachment migrate descendant
run and preview associations.

Linked individual cards expose duplication, saving and editing saved-card
history, and preset revision review. These use project-scoped resolved card IDs
and chain versions; verified saved or preset revisions are applied as local
field entries without mutating the source. Duplicates are local cards. Applying
a saved revision verifies both its library revision and the card draft version.
Unscoped legacy endpoints continue to reject linked-card writes.

Archived local cards retain their original ID, settings and parent origin. A
linked restore checks both the chain version and the archived record version
under the write lock. It reconnects an available effective parent, while a
missing or hidden parent requires explicit confirmation to restore disconnected.
The resulting graph and every descendant are validated before commit. Saving an
archived card creates a library entry without restoring it, using the same two
versions. Character and card detachment remap archived parent origins alongside
active-card edges, so a later restore can retain its connection.

Archiving keeps card-specific references for restoration. Permanent deletion
removes the owner's links for that card, archives its uploaded references and
clears descendant masks and overrides for those assignments in one transaction.
Backing images, saved runs and independently preserved assignments remain intact.

## Source-card preservation

A source-card preservation preview returns affected descendants and a version
for each character in the chain. Choosing **Preserve** materializes the
resolved card in each visible direct child, preserving its local overrides and
projected identity. As with single-card detachment, inherited card-specific
assignments become local links to the same images in the same input order.
Later source replacements do not change them. Shared character references
continue to follow the source. Descendant assignments, reference masks,
edges and history associations are remapped in the
same transaction, while run snapshots remain unchanged. Hidden branches remain
hidden. Removal fails atomically if the source has dependent cards, a preview is
stale, a descendant is unavailable, or preserving hidden work fails. A direct
child that hides the source while retaining overrides or card-specific assignments
in its branch receives an archived local
copy with its effective values and stable projected identity; descendant history
and archived parent connections are remapped. Hidden cards without local edits
remain hidden and are not materialized.

The preview identifies blockers in each direct branch: local overrides, frozen
fields, locally owned card-specific references, and active or archived cards
connected to the source card. **Preserve
the card** is always available. The other choices depend on the blockers:

- **No blockers:** The dialog defaults to **Preserve the card**. Choosing
  **Remove the card** (`remove`) instead removes the inherited card and obsolete
  hidden masks without changing run history.
- **Blockers:** Plain removal is disabled. The default is **Remove the inherited
  card and preserve blocked versions** (`remove_preserving`). Visible blocked
  cards become local copies and hidden blocked cards go to the archive. Run
  associations follow the copies without changing the submitted snapshots.

The transaction rechecks blockers and reviewed versions before applying removal
choices. See the [worked trace](architecture/subsystems/inheritance.md#worked-trace).

## Bulk character trash

The library selection and character-folder deletion flows review linked
boundaries before trashing. Active surviving boundary characters are detached
in the same transaction as the trash operation; their descendants stay linked.
Already-trashed descendants remain in trash with their parent relationships.
Restore an unavailable source before restoring a linked trashed descendant.
The review rejects stale database state, active runs and missing required
reference files. File-copy or validation failures roll back the entire operation.
Individual trash still blocks a source with linked children until detachment.

Legacy unscoped card mutations reject linked characters; linked-aware individual
card actions use project-scoped routes. Removing a source card from a branch is
blocked when local edits, frozen fields, or active or archived card connections
would be lost. Preserve the branch, keep the blocked versions independently
or resolve those dependencies first.
