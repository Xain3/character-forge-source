# Asset features

Image viewing, image search, tags, usage information, and export controls live here, together with their feature tests and helpers. Workspace-wide gallery coordination belongs in [`../../workspace/`](../../workspace/README.md). Keep user-authored data and provider output untranslated.

`useReferenceActions` coordinates uploads, gallery reuse, and reference removal and replacement reviews. `referenceCapacity.ts` combines application limits with card-specific model capabilities and workflow mappings for the controls. The backend validates the resulting references, including those inherited by linked characters.
