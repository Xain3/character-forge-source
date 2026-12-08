# Frontend localization catalogs

Catalogs are grouped by language code, with language-neutral filenames inside
each folder. English (`en/`) is the only shipped locale and the fallback language.

| File | Purpose |
| --- | --- |
| `interface.json` | Shared interface messages and feature catalogs, including common actions, language settings, frontend errors, card actions, image viewing, generation details, and model management. |
| `workspace.json` | The main workspace, navigation, studio settings, card/workflow/token editors, notifications, and known application-controlled metadata labels. Keys live under `workspace`. |
| `components.json` | Supporting component messages for card libraries, generation controls and version history, plus formatted selection and run-all messages. Keys live under `components`. |
| `diagnostics.json` | Frontend log and console messages, loaded independently from interface messages. Not used for user-visible errors. |

`frontend/src/i18n/i18n.ts` merges the three interface files into one i18next
`translation` namespace. Keep their top-level keys distinct so one file does not
overwrite another. `frontend/src/i18n/diagnosticsI18n.ts` loads `diagnostics.json` into
a separate instance with an independently selected language. Adding a language
folder alone does not enable it; resources and supported languages must also be
registered in the corresponding instance.

Use complete messages, named interpolation such as `{{title}}`, and i18next
plural forms such as `_one` and `_other`. Format dates, numbers, and lists through
the helpers in `frontend/src/i18n/i18n.ts`. Store frontend-generated errors as
`InterfaceError` and render them with `interfaceError` so existing alerts follow
interface-language changes.

Do not translate prompts, user-authored content, saved snapshots, or
machine-readable values. Backend/provider messages remain verbatim in their own
language; never interpret arbitrary error text as a translation key. For
rich-text translations, supply user content as React text children in named
components rather than interpolating it into parsed markup.

See the repository README's **Localization** section for configuration and
intentional exclusions.
