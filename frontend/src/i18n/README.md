# Localization code

`i18n.ts` configures interface translations and formatting; `diagnosticsI18n.ts` handles diagnostic text. Tests cover localization behavior and locale routing. Catalogs and their conventions are documented in [`../locales/`](../locales/README.md).

Use complete messages with named interpolation and plural forms. Do not translate user-authored content, model IDs, snapshots, or provider output.
