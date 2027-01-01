# Project documentation

Use the [architecture review guide](architecture/README.md) to trace a user
journey across changes, review a subsystem and record decisions.

The [FLUX guide](flux.md) covers bundled ComfyUI presets, model files, licenses and edit support.

`design-report.md` describes interface design primitives, theming, and shared styling conventions. `frontend-refactor-integration.md` records frontend refactor integration guidance. The [project README](../README.md) covers setup, operation, and user-facing behavior.

## Character tags in the library

**Proposed decision for [#50](https://github.com/Xain3/character-forge-source/issues/50):**
give characters their own studio-wide tag vocabulary. A creator can find all
`healer` characters across settings, then narrow one setting to healers marked
`needs review`. Neither label describes every portrait or card of that character.
This is a future extension, not a requirement for the
[initial library (#4)](https://github.com/Xain3/character-forge-source/issues/4#issuecomment-7321877424).

### Alternatives

| Approach | Discoverability | Consistency | Implementation cost |
| --- | --- | --- | --- |
| One catalog for images and characters | One picker, but image-only terms crowd character suggestions | One spelling; a rename or deletion unexpectedly affects both | Reuses names but needs cross-type counts, confirmations and updates |
| Separate catalogs with explicit links | Related terms are easy to find once linked | Independent meanings, but users must understand which changes propagate | Highest: manage links, conflicts and broken links |
| Independent catalogs (chosen) | A character-only picker shows relevant terms, even before assignment | Familiar controls; the same spelling can mean different things | Separate storage and validation, no synchronization |

[Image tagging (#9)](https://github.com/Xain3/character-forge-source/issues/9#issuecomment-7410191963)
established a shared image vocabulary, a manager and all/any filtering. Reuse
those interactions, not the IDs or the rule that finished images copy source
tags. Never infer or propagate character tags from images, covers, cards or
folders, or vice versa.

### Acceptance criteria for implementation

1. **Find and edit.** In both full-library views (grid and list), show assigned
   labels and offer **Edit character tags** separately from opening a character.
   Search existing labels, select several or create one inline, and remove
   individual assignments. Save applies the changes together; Cancel discards
   them. Removing the last use leaves the label available. Keep the home preview
   and recent sidebar unchanged.
2. **Validate and manage.** Trim surrounding whitespace and lowercase names;
   require 1–40 Unicode code points after normalization. Reject control
   characters and enforce case-insensitive uniqueness on the server. Entering
   ` Healer ` offers the existing `healer` rather than a duplicate. List unused
   labels and separate active and trashed character counts in **Manage character
   tags**. Rename everywhere; a collision requires explicit confirmation to
   merge, keeping each assignment once. Confirm deletion with affected counts;
   delete only the label and its assignments, never characters or same-named
   image or card tags. Failed or cancelled operations leave no partial changes.
3. **Narrow the current view.** Following
   [folders (#11)](https://github.com/Xain3/character-forge-source/issues/11#issuecomment-7322787476),
   intersect **All**, **Unfiled** or the selected folder with the existing full
   or display name search and a separate exact-tag filter. Match **All** selected
   tags by default, offer **Any**, and make **Untagged** exclusive. With no
   selection, include tagged and untagged characters. Show active filters and a
   clear-tags control even at zero results. Switching views retains filters;
   clearing tags preserves folder, query and sort. Tagging never files a
   character; changing folder membership never relabels one.

   For example, a folder contains two healers, only one marked `needs review`.
   A third healer lives outside the folder. Filtering that folder by `healer`
   and `needs review` returns one character with **All** and two with **Any**,
   never the third.
4. **Preserve ordering.** Apply the existing recently opened (default), recently
   edited or name sort and tie-breaks to matches. Tag operations neither open a
   character nor advance its edit timestamp.
5. **Persist independently.** Store stable tag IDs and character assignments in
   the studio database, shared across browsers and retained after restart.
   Existing and new characters, duplicates, **Create new from** copies and
   variants start untagged. Like folder membership, labels are organizational,
   not inherited settings. Detaching a variant preserves its own labels. Keep
   tags out of prompts, generation snapshots and history.
6. **Recover predictably.** Trash hides characters from results but retains
   assignments. Both linked and independent restore use current assignments:
   renames and merges follow through, deleted tags stay deleted even if the name
   is reused. Folder-driven trash follows the same rule.
7. **Verify accessibility and failures.** Test both views with keyboard-only
   navigation and a screen reader. Label controls and removal actions by name,
   expose selection without relying on color, announce result counts and errors,
   and return focus to the trigger or filter if the edited item disappears.
   Localize controls and messages, not user labels. On save failure retain edits
   for retry. Cover normalization, conflicting writes, persistence, isolation,
   filtering and recovery in backend and frontend tests as applicable.

### Dependencies and limits

No change to #4, #9 or #11 is required first. Confirm the vocabulary and copy
policy in #50 before implementation. Defer bulk editing and nested queries
until single-character editing and simple filters prove insufficient. If
accounts are introduced, decide who may manage shared labels and whether
private labels or per-user filter preferences are needed before exposing
counts or suggestions across users. That does not block the local studio.
