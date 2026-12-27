# Asset features

Image viewing, image search, tags, usage information, and export controls live here, together with their feature tests and helpers. Workspace-wide gallery coordination belongs in [`../../workspace/`](../../workspace/README.md). Keep user-authored data and provider output untranslated.

`useReferenceActions` coordinates uploads, gallery reuse, and reference removal and replacement reviews. `referenceCapacity.ts` combines application limits with card-specific model capabilities and workflow mappings for the controls. The backend validates the resulting references, including those inherited by linked characters.

### Reusing an image

Project responses keep original images in `assets` and return new associations in `reference_links`. Each link has its own `id` for removal and an `asset_id` for the image. Use `asset_id ?? id` when loading a thumbnail or opening an image. Uploaded references and older projects can still have reference roles directly on assets.

A run snapshot keeps the original image ID in `references[].id` and the assignment ID in `reference_id`. Removing a link leaves the image and saved snapshots intact.

Use `projectReferences` to combine uploads and links in the server's `reference_order`. Preserve that order when filtering by card so numbered workflow slots match the displayed list. `referenceImage` resolves the original ID from a visible link when the image belongs to an ancestor and is absent from the local gallery.
