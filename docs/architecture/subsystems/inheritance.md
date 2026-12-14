# Character and card inheritance

A linked character follows its source until the user overrides or freezes a
value. An independent character owns its copy. A link between characters and
a connection between two pipeline cards serve different purposes. Detaching
one card can leave the character linked and other cards inheriting normally.

Read the [linked variant design](../../linked-variants-design.md) for storage
and identity rules and the [bulk preservation plan](../../linked-bulk-preservation-plan.md)
for the original trade-offs. Check current code when those plans differ.

## Rules to check

- Apply changes from the oldest ancestor to the leaf. An explicit empty prompt
  still overrides its source. Freeze captures a value and reset resumes
  inheritance. Hiding an item must retain its edits for later use.
  See [resolve](../../../backend/app/linked_resolution.py) and the
  [resolution cases](../../../backend/tests/test_linked_resolution.py).
- Follow the stable origin used by overrides and the character-local ID used
  by the interface. Track both when ownership changes. A connection and its
  history must still point to the intended card. See
  [read and project_cards](../../../backend/app/linked_persistence.py).
- Recheck the reviewed versions and dependencies before a destructive write.
  A stale review or failed copy must leave usable data intact. Preserved image
  references need readable bytes. Existing run snapshots must retain the inputs
  used at submission.

## Worked trace

This example follows application behaviour at `43fdb67`. Start with bulk
trash and recovery (#118), removal blockers (#120) and descendant preservation
(#121). Create a Portrait card on the source character, then create a chain of
linked characters: Source, then Branch, then Middle, then Grandchild. In Middle,
connect a new card to the inherited Portrait. In Grandchild, override Portrait's
prompt and connect a new local card to Portrait. Submit a generation for
Grandchild's Portrait, then remove Portrait from Source.

1. The [removal helper](../../../frontend/src/features/cards/sourceCardRemoval.ts)
   requests a preview. The [dialog](../../../frontend/src/features/cards/CardPreservationDialog.tsx)
   defaults a branch with blockers to `remove_preserving` and an unblocked one
   to `preserve`. [Dialog assertions](../../../frontend/src/features/cards/CardPreservationDialog.test.tsx)
   cover both defaults. [Workspace](../../../frontend/src/Workspace.tsx) submits
   choices and preview versions together.
2. The [service](../../../backend/app/services/linked_operations.py) calls
   [preserve_and_remove_card](../../../backend/app/linked_lifecycle.py).
   Plain `remove` conflicts when local edits or active or archived connections
   depend on the card. Choosing `preserve` keeps a visible card at the direct
   child. Choosing `remove_preserving` instead localises the work at each
   blocked descendant, processing ancestors first so deeper connections can
   follow the new identities.
3. In [test_remove_preserving_materializes_blocked_cards_down_the_branch_and_keeps_history](../../../backend/tests/test_card_branch_choices.py),
   plain removal returns 409. With independent preservation, Middle keeps the
   source prompt because its connection makes it a blocker. Grandchild keeps
   its edited prompt. Each dependent card points to its local copy of Portrait.
   The run follows Grandchild's copy and its snapshot stays equal to the original.
4. Repeat with a hidden override. In the same file,
   `test_remove_preserving_archives_hidden_override_and_clears_linked_override`
   finds the edited prompt in the child's archive, with no visible card or
   remaining linked override. A hidden copy avoids unexpectedly putting the
   card back on the board.
5. To investigate undo, identify what the user can restore.
   [restore_archived_card](../../../backend/app/services/cards.py) recreates an
   individual card and validates descendants. The [archived connection cases](../../../backend/tests/test_linked_archived_cards.py)
   restore dependent cards against a preserved parent while the source stays
   empty. Restoring the source card does not reverse the branch operation:
   preserved local copies and their later edits stay local. If a restored
   origin would collide with a descendant's projected local-card ID, the origin
   is hidden at that descendant; unrelated branches can inherit the restored
   card. The [restoration cases](../../../backend/tests/test_hidden_card_preservation.py)
   verify that descendants remain readable and generatable. Unhiding a
   conflicting origin is rejected until the local identity conflict is resolved.

## Related scenarios

- **Replace a reference.** Keep the old image on one branch and accept the
  new one on another. [Reference replacement cases](../../../backend/tests/test_reference_replacement.py)
  compare bytes, ownership and the previous run snapshot. Check active inputs
  separately from [uploaded output versions](../../../backend/tests/test_card_image_upload.py).
- **Trash a parent.** Compare individual trash with
  [apply_bulk_trash](../../../backend/app/services/projects.py), which detaches
  active survivors at the selection boundary. Already trashed linked children
  can still require their source. Compare restoring the chain with independent
  [snapshot recovery](../../../backend/app/services/linked_recovery.py).
  See the [project lifecycle cases](../../../backend/tests/test_project_lifecycle.py)
  and [snapshot and rollback cases](../../../backend/tests/test_linked_persistence.py).

## Open questions

After preservation and source restoration, the origin is hidden only where a
local copy would collide with its projected identity. This preserves later
local edits rather than silently reconnecting them to the source; it is not a
full undo of the preservation operation. If the user also selected an older
image, which version remains displayed and which bytes reach the next request?
Trace that combined sequence before drawing a conclusion from the individual
cases.

Add dated [reviews](../reviews/README.md) and [decisions](../decisions/README.md)
here as maintainers accept them.
