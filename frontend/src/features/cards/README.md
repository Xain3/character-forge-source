# Card features

Card editing and selection, archived and saved cards, layout templates, primitive presets, preset updates, and card-specific controls live here. Tests sit beside the relevant components and helpers. Cross-feature coordination belongs in the workspace; see the [frontend structure guide](../../README.md).

`useCardExport` owns single-card and selected-card export dialogs, downloads and settings updates. Editors retain the card and linked versions reviewed when opened, even if the workspace refreshes before saving.
