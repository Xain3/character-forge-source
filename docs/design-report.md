# Design primitives and main components

Inventory of the current React interface, based on the source and a read-only inspection of the running workspace. Values are implementation details, not a separate design-system specification. “Primitive presets” in the product are reusable generation-card content; they are distinct from the visual primitives described here.

## Schema

```text
Palette (raw colors)
  → semantic color roles
    → global HTML elements and CSS patterns
      → feature controls and dialogs
        → workspace screens and workflows
```

The palette and semantic colors are defined in [palette.css](../frontend/src/styles/palette.css). Global rules and common patterns live in [style.css](../frontend/src/styles/style.css); feature styles are imported by [Workspace.tsx](../frontend/src/Workspace.tsx) or their associated components. These styles are global: component boundaries do not scope selectors, and later stylesheets can override earlier rules. The application uses native HTML elements and CSS classes extensively; it does not have a general-purpose React component library for every primitive.

## Theming

The workspace header has an icon button beside the settings button that cycles between System, Light and Dark. System is the default and follows the device's color scheme as it changes. Studio settings also provides these modes, controls for body and heading font stacks, accent color and button radius, plus an advanced CSS editor. Select **Apply appearance** to save custom styling; **Reset appearance** restores System and clears customizations. Appearance is independent of the studio settings save button. Switching modes from either control preserves customizations, including advanced CSS.

```text
Theme
  ├─ colors: palette and semantic roles
  ├─ typography: families, sizes, weights, line heights, letter spacing
  ├─ geometry: spacing, radii, border widths, component dimensions
  ├─ effects: shadows, overlays, focus, motion
  └─ component overrides: button, input, card, tabs, dialog, …
```

| Theme group | Parameters | Current implementation |
| --- | --- | --- |
| Colors | Semantic `--color-*` roles, including surfaces, text, borders and statuses. | System selects the device's dark or light preference; [light-theme.css](../frontend/src/styles/light-theme.css) supplies light values. The accent control also sets accent hover, muted accent, focus and selected borders. Advanced CSS can override any role independently, including `--color-on-accent` for contrast. |
| Typography | Body, heading, display and code font stacks; base and control sizes and body line height. | Shared tokens are in [theme.css](../frontend/src/styles/theme.css); other text styles can be overridden by selectors. |
| Geometry | Button, input, card and dialog radii and button padding. | Shared tokens cover common components; other dimensions and spacing can be overridden by selectors. |
| Effects and states | Dialog and menu shadows, focus, hover, disabled states and motion. | Dialog and menu appearance have shared tokens; other effects and states can be overridden by selectors. |
| Component overrides | Styles for buttons, inputs, cards, tabs, menus and dialogs. | Advanced CSS is appended after the application styles; normal CSS specificity still applies. |

Examples of the shared CSS tokens and their dark-mode defaults:

```css
:root {
  --font-body: 'DM Sans', sans-serif;
  --font-heading: Manrope, sans-serif;
  --font-code: monospace;
  --font-size-base: 16px;
  --font-size-control: .875rem;
  --line-height-body: 1.6;
  --button-padding: 9px 13px;
  --radius-button: 7px;
  --radius-input: 6px;
  --radius-card: 11px;
  --radius-dialog: 14px;
  --dialog-shadow: 0 20px 100px var(--color-shadow);
  --menu-background: var(--color-surface-raised);
  --menu-border: var(--color-border-control);
  --menu-radius: var(--radius-button);
  --menu-shadow: 0 8px 24px var(--color-shadow);
  --button-background: var(--color-surface-control);
  --button-text: var(--color-text-button);
}
```

The global button rules consume `--button-background`, `--button-text`, padding and radius. Split buttons retain square inner corners and use the shared radius on their outside edges. Cards and their image corners share `--radius-card`; floating menus share the menu tokens. Advanced CSS can override tokens or target selectors and states directly. For example, `:root { --radius-card: 4px; }` changes card corners, while `.primary:hover { filter: brightness(1.05); }` customizes a state. Rules apply document-wide, including portal-rendered dialogs.

Font-family tokens select fonts but do not load them: use installed fonts or define a font with `@font-face` in advanced CSS, and include fallbacks. The bundled Google Fonts import loads only the default fonts. Custom CSS is applied as written, so theme authors should check alternate fonts for overflow, contrast, keyboard focus, reduced motion and responsive states. CSS custom properties cannot be substituted into media-query conditions; use media queries directly in advanced CSS when needed. Theme persistence and application are implemented in [theme.ts](../frontend/src/features/settings/theme.ts), and the editor in [ThemeSettings.tsx](../frontend/src/features/settings/ThemeSettings.tsx). The header icon cycles System, Light and Dark, while [ThemeModeSelector](../frontend/src/features/settings/ThemeModeSelector.tsx) remains available for selection controls elsewhere.

## Visual foundations

### Color

| Role | Token and current value | Typical use |
| --- | --- | --- |
| Canvas | `--color-canvas` → `#101419` | Main background |
| Sidebar | `--color-sidebar` → `#14191f` | Header and sidebar |
| Card / raised surface | `--color-card` → `#191f26`; `--color-surface-raised` → `#1b222a` | Cards, dialogs, gallery items |
| Control / input | `--color-surface-control` → `#222932`; `--color-surface-input` → `#111820` | Buttons and form fields |
| Borders | `--color-border` → `#333b44`; `--color-border-control` → `#3b4652`; `--color-border-selected` → `#947446` | Separation, controls, selected states |
| Text | `--color-text-primary` → `#e5e8ea`; `--color-text-muted` → `#8b96a3`; `--color-text-subtle` → `#6f7a87` | Primary, secondary and quiet text |
| Accent / focus | `--color-accent` → `#dca957`; `--color-accent-hover` → `#e6b86c`; `--color-focus` → `#e3af5c` | Primary actions, active tabs and focus |
| Status | `--color-success` → `#8dc5a1`; `--color-warning` → `#e4b86f`; `--color-danger-status` → `#e29c86` | Completion, waiting/running and failures |
| Feedback / overlay | Error and success surface, border and text tokens; `--color-overlay` → `#080b10c9` | Notices, alerts and modal backdrops |

The palette also exposes charcoal, gold, sand, coral, sage and alpha primitives. Deliberate image-related colors and a few decorative treatments remain literal; the semantic token list is not an exhaustive map of every rendered color.

### Type, geometry and iconography

| Primitive | Current implementation |
| --- | --- |
| Typography | DM Sans for body and controls; Manrope for headings and branding, loaded from Google Fonts, with sans-serif fallbacks. Root size is 16px; standard button text is `.875rem`, headings are `2rem`, `1.1rem` and `1rem` for h1–h3. Welcome heading and mobile rules override these sizes. |
| Spacing | No central spacing scale. Common gaps and padding include 6, 8, 12, 16, 20 and 24px, with component-specific values. |
| Corners | Shared radius tokens default to 6px for inputs, 7px for buttons and menus, 11px for cards and 14px for dialogs. Small badges and image-specific controls retain their own geometry. |
| Borders and depth | Mostly 1px borders with subtle charcoal contrast. Dialogs and floating menus use shadows; the modal backdrop also applies a 5px blur. |
| Icons | [`lucide-react`](../frontend/package.json) supplies line icons, generally sized per usage. Icon-only controls commonly use the `.icon` class and accessible labels. |
| Motion | Hover brightness and border/color changes are common; there is no shared motion token or animation system in the inspected CSS. |

See [style.css](../frontend/src/styles/style.css), [button-interactions.css](../frontend/src/styles/button-interactions.css) and [generation-cards.css](../frontend/src/styles/generation-cards.css) for definitions and overrides.

## Common interface patterns

[Character markers](../frontend/src/features/projects/CharacterMarker.tsx) pair
an ordered sequence of shapes with a color on a dark backing in both themes.
Show them beside names or over covers, including in selection and confirmation
dialogs. The saved-card action shows one only for ambiguous destinations.
Controls with explicit labels describe the marker separately for screen readers.

These are CSS/HTML patterns, not necessarily independently exported React components. See [style.css](../frontend/src/styles/style.css) and the linked feature files.

| Pattern | Structure and states | Examples |
| --- | --- | --- |
| Buttons and links | Default, `.primary`, `.secondary`, `.icon`, `.danger` and `.selected`; disabled opacity and visible focus outlines. Hover behavior has global overrides. | Primary generation action, icon settings button, export link. |
| Form controls | Native inputs, textarea, select, checkbox, range and file input with labels. Text inputs have dark surfaces, borders and focus treatment. | Generation instructions, model selection, reference upload. |
| Select and size controls | [FitSelect](../frontend/src/shared/FitSelect.tsx) fits the selected label while retaining a native menu; [SizeControl](../frontend/src/shared/SizeControl.tsx) combines ratio filtering, presets, custom dimensions and validation. | Model and generation settings. |
| Tabs and toolbar | Horizontally scrollable tab row with an icon for each workspace section, an active underline and count badges; at narrow navigation widths, only the active tab shows its label and count. The generation and gallery toolbars stack their headings and actions as available width shrinks, then arrange actions in a compact grid while keeping split buttons together. Workspace search and its placeholder scale down beside the tabs at narrower widths, and search moves to its own row on small screens; it supports name and tag modes, grouped cross-section results, and a filter popover. Batch actions disclose when selected cards are hidden by the current search or filters. | Generation cards, templates, saved cards, gallery and history. |
| Cards and image surfaces | Bordered dark containers, image areas, titles, metadata and actions. The generation card art is square in the later feature stylesheet; gallery images use a transparency checkerboard. | Generation cards, asset gallery, history rows. |
| Dialogs and menus | `.overlay` + `.modal` establish the shared visual shell; feature-specific dialogs and menus manage their own interaction. Some use portals and nested z-index layers. | Image viewer, generation details, export, settings. |
| Delayed previews | Search-result previews appear after a brief hover or keyboard-focus delay, use viewport-aware popovers that remain open while hovered and dismiss with Escape, and show available card prompts, artwork, or card-set contents. | All-sections workspace search. |
| Feedback and states | `.alert`, `.notice`, status text, badges, empty states, inline validation and confirmations. Generation cards show a colored status dot aligned with the first title line, with a localized accessible label and tooltip; duplicate status-only messages are hidden while progress and actionable details remain visible. Run history retains status text and messages. | Completed/failed runs, error messages, empty gallery. |
| Disclosure and selection | Native `details`/`summary`, dropdown menus, checkboxes and split actions appear across feature controls. | Archived cards, card options, selection actions. |

The code contains accessibility practices such as labels for icon buttons, `:focus-visible` styles and dialog roles. Focus management, Escape handling and keyboard behavior are implemented per feature—for example in [ImageViewer.tsx](../frontend/src/features/assets/ImageViewer.tsx) and [GenerationDetails.tsx](../frontend/src/features/generation/GenerationDetails.tsx)—so the common visual dialog shell alone does not guarantee identical behavior everywhere.

### Collection design conventions

Apply these conventions to libraries, galleries, boards, sets and histories.
Use the [browser verification matrix](../AGENTS.md#collection-ui-verification)
when changing a collection or its shared controls.

| Area | Design decision |
| --- | --- |
| Heading | Pair the collection name with the visible result count. Keep the primary action, such as Add card, within reach above the results. A tab badge may show the full total. |
| Toolbar | Group search, folder, filters, sort and view controls according to the available actions. Keep common tasks visible and put advanced rules and management behind a disclosure. Let groups wrap before they crowd the first item. |
| Filters | Show active criteria and a clear action when the panel closes. Carry the summary across tabs where the filter applies. Distinguish an empty collection from zero matches and offer the appropriate next action. |
| Grid | Keep a single item at a normal column width. Give artwork a stable frame, preserve its aspect ratio and reserve room for selection and version controls. Align primary actions across uneven card heights. |
| List | Keep the thumbnail, name, status and relevant tags available for scanning. On narrow screens give secondary actions and expanded details a full row. Preserve selections and unfinished edits when switching views. |
| Text and dialogs | Let titles, tags, filenames and provider messages break inside long strings. Keep close controls reachable. If a compact control abbreviates a name, retain its full accessible label and expose the full name nearby. |
| Selection | Show the selected count and explain how many hidden items an operation includes or excludes. Offer to clear hidden selections while preserving visible ones. Confirm destructive actions against the actual affected set. |
| Interaction | Keep keyboard focus visible, label icon buttons and pair status colors with text. Expanded content must leave actions reachable at the available container width. |

The Generation Board, Character Library, Asset Gallery and standalone Image Search share [SelectionFeedback](../frontend/src/shared/SelectionFeedback.tsx) when filters hide selected items. Clearing hidden selections preserves visible selections. Board run and bulk actions include all selected cards until cleared. Workspace tag filters, standalone Image Search and Model Manager share [ActiveFilterSummary](../frontend/src/shared/ActiveFilterSummary.tsx) to show active filter criteria and a clear action.

Selection scope varies by operation. Character trash review includes filtered
selections. Gallery bulk actions include folder-hidden images and exclude
search- or tag-filtered images. Standalone Image Search batch tagging excludes
search- or tag-filtered images. Clear history applies to all finished current
runs, so its confirmation gives the affected count even when filters are active.

### Card selection in dialogs

Use the shared `CardPicker` for compact card choices rather than embedding board tiles and their actions. Rows and expandable slices share a main-image preview, title, provider and model or workflow, tags and contextual status. Search matches title, model and tags without changing layout. Small single selections with enough width and a fine hover pointer use a radio strip (Left/Right, then Enter); narrow, touch or larger selections use an inline combobox and listbox (Up/Down, then Enter). Multiple selection uses checkbox rows with optional accessories, keeping revision controls outside listbox options.

Saved cards and card sets share visible tags and expandable long prompts. The saved library uses a responsive grid with an archive toggle and shows revision controls for cards with multiple revisions. Card sets keep a scrollable set list beside the selected set on wide screens and above it on narrow screens. The selected revision controls the preview. Tags belong to the individual cards in a set.

Run history aligns status, title, timestamp and actions in columns. Narrow containers place status and time above the title and let expanded request snapshots use the full row. The count follows name and status filters. Clear history still applies to all finished runs after confirmation.

**Card sets** uses the multiple-selection dialog for adding character or saved cards to a draft and applying a set to a character. Draft additions start empty; applying starts with every card in the inspected revision selected. Search preserves selections and saved revision choices. Only active cards are offered, without reference compatibility or archive filters.

**Saved cards** uses the same dialog without switching workspace tabs. Character imports offer optional connection metadata for connected cards. Card set imports include set and revision controls; changing either resets the selection.

**Project export** uses the shared multiple-selection picker for card inclusion. Search and filtering preserve selections. The export table remains focused on per-card format, size, versions and advanced options for the included cards.

**Use as reference** opens the same picker from gallery and card menus. The originating card is selected when compatible. The picker shows capacity for each target, and the role controls show only roles the selected model or workflow supports. Changing targets keeps the role when possible, otherwise the picker shows the first supported role. A live summary names the image, role and target before confirmation. Duplicate assignments are disabled. **Compatible only** filters out targets that require manual removal. Full cards allow a replacement review before confirmation. Archived cards appear only on request and cannot be selected.

The card reference list follows the same order as the generation snapshot, including inherited images and uploads. **Use as reference** also works for an inherited image outside the local gallery. **Inspiration** shows a single thumbnail per image even when several cards or roles use it.

### Intentional overrides

| Override | Reason |
| --- | --- |
| Image checkerboards, placeholder gradients and their text colors | These identify transparency or keep placeholder content legible over artwork; they are independent of interface surfaces. |
| Status colors and the older-revision info color | Status conveys meaning independently of the selected accent; `--color-info` and the status roles can be themed separately. |
| Split-button inner corners, image focus ring width and offset | Joined controls need square inner edges; the wider inset image focus ring remains visible against image content. Both use shared theme colors and outer radii. |
| Menu positioning, width and stacking; dialog stacking and scrolling | Anchors, portals, nested dialogs and viewport sizes differ by workflow. Their shared visual shell does not change these functional rules. |
| Responsive breakpoints and compact badges, tooltips and controls | Layout and small elements need dimensions suited to their content and available space. |

For responsibility boundaries and integration guidance for concurrent work, see [frontend refactor integration](frontend-refactor-integration.md).

## Model selection

Studio settings groups the writing model and image defaults under **Models**. On narrow screens **Go to models** moves keyboard focus to the section. Defaults take effect on Save. Opening settings reads local configuration without calling a provider. The header has no global model picker.

- The wand shows the provider and writing model above inspiration. Its selection lasts for one dialog. An incompatible image remains attached until the user removes it or changes models.
- Card and saved-card editors place provider and override controls before advanced parameters. The generation board shows the effective destination, inheritance and any blocking conflict in text. The model manager retains aliases, ordering and visibility. Developer mode adds identifiers and per-operation availability details.
- Google writing and Nano Banana image choices use the same provider inventory. Changing the card provider clears its model, workflow and parameter overrides. Nano Banana shows aspect ratio and supported resolutions beside the model settings. Fixed-size models explain why the size control is absent. Both editors use the same fields and expandable help for keyboard, pointer and touch users. Model help caps the displayed reference count at the Studio limit. Card editors name incompatible parameters above the prompt, including settings the model no longer exposes. **Clear incompatible settings** removes only those entries from the draft. Card pickers resolve inherited models by provider.
- The board shows image settings and the scope of **Run all**, including filtered cards. Hosted generation and revision reviews link to the applicable provider’s pricing. The links use fixed public URLs and open only on request. The app has no account rates or balance data. **Change card settings** is available before starting a series, including when the current request is valid.
- [Output cost labels](../frontend/src/shared/imageCost.ts) compare settings within one model. Google uses the effective image size, including inherited defaults. OpenAI uses image count, pixel area and quality. Automatic settings display a variable cost. The bands are qualitative heuristics and exclude input costs, retries and account pricing. A revision uses its reviewed snapshot or selected replacement. ComfyUI workflows have no hosted pricing label.
- The edit dialog and gallery feedback form show the original destination and inputs. Incompatible edits require a compatible replacement and show parameter changes before submission. The replacement affects only the new revision.

The responsive checks in [models.pw.mjs](../frontend/browser/models.pw.mjs) capture setup, wand, override and recovery states at 320, 390, 768 and 1366 CSS pixels with mocked data.

### Advanced provider setup

[Advanced provider setup](custom-providers.md) is a separate page, reached from Studio settings, so that keys are never typed into the workspace. It shares the palette and theme tokens through [provider-setup.css](../frontend/src/styles/provider-setup.css) and follows the System, Light or Dark choice. It deliberately loads neither the global stylesheet, web fonts nor custom theme CSS, which its Content Security Policy would block. Workflows show configured providers as ordinary model choices with their endpoint.

## Character profile and generation instructions

The [workspace sidebar](../frontend/src/features/projects/CharacterProfile.tsx)
separates who the character is from what to render. **Character profile**
groups two optional free-form fields. The hint “Used in every card’s prompt”
and **Generation instructions** remain visible when the profile is collapsed.

[Prompt fields](../frontend/src/shared/PromptField.tsx) show Undo and Redo
beside the label. When assistance is configured, a wand to the left of Undo
opens a working draft with independent history. Inspiration expands to show
optional profile fields, card prompts and one image when supported. Inspiration
and character references share the dashed add tile and thumbnail controls from
[ReferenceImage](../frontend/src/shared/ReferenceImage.tsx). Replace and remove
appear on the selected image or below it on touch screens. These actions in
Inspiration affect only the prompt draft. Empty
drafts offer Generate or Surprise me. Existing drafts offer Edit, Add and
Replace. Try again repeats the previous input. Accept commits a single field
edit. Descriptions and personalities each have their own writing instructions.

| Where to write | Suggested guidance | Example |
| --- | --- | --- |
| Description | Describe the character’s appearance, role and background. | A sky courier with cropped black hair and a brass monocle. |
| Personality | Describe traits that can guide expression and body language. | She hides her fear of heights behind a confident smile. |
| Generation instructions | Specify visual details for every card. | Show the monocle over her right eye and dress her in a red flight suit. |
| Card prompt | Direct this image only. | Show her gripping a rooftop railing, looking down. |

[Prompts](../backend/app/domain.py) include settings instructions, description,
personality, generation instructions, card prompt, then feedback. Blank fields
are skipped, so older characters retain their original prompts. Request-only
edits use just the edit request. Revisions use the profile captured in the
original [run snapshot](../backend/app/service.py), not subsequent edits.

Linked variants inherit each field separately until overridden or frozen.
Resetting one field restores inheritance for that field alone. Duplicating or
detaching a character copies its resolved values.

## Character names

Use [characterNames.ts](../frontend/src/features/projects/characterNames.ts) for character labels. The library shows `characterName` with the full name below it when different. For compact controls, pass the complete active character list to `compactCharacterName` so aliases that collide with another alias or full name fall back to the full name, even in filtered views. Check abbreviated prefixes with `isAmbiguousCharacterName` in truncated mode before displaying them. Keep the full name available to assistive technology and on hover, and use it for headings and destructive confirmations.

Preservation dialogs pair each branch name with its persistent character marker.
Use the marker's localized description in accessible group names and in text
summaries of affected or blocked characters.

## Bulk character trash

The character library pairs the result count with its heading. Search, folders,
the expandable Tags panel, sort, the Grid/List switch and Trash share a wrapping
toolbar. Active filters remain visible when Tags closes. Grid cards place the
selection checkbox and marker in opposite corners and keep actions by the name.
Full names appear below display names, followed by a localized list of tags.
On narrow screens list rows move selection and actions below the identity.
Selecting characters reveals a review action below the toolbar. When search, folders or tags hide selected characters, show the total and hidden counts alongside review. Clear hidden selections keeps visible selections intact. The collapsed
rail uses an image search icon with a hover and keyboard focus label.
A modal reviews selected characters, surviving linked boundaries,
already-trashed descendants, and blockers before a confirmed operation. Folder
deletion uses the same review when linked characters are affected.

## Selector audit

Prefer visible radios for a small, stable set when seeing alternatives together helps users compare them and the group fits the available space. The image-export dialog now presents its four stable output formats as a labelled radio group; it wraps on desktop and stacks on narrow screens. Native radio behavior supplies keyboard selection, and the enclosing disabled fieldset keeps the choices unavailable during export.

Token PNG/WebP format, selected-card shared export format, and the two card-saving policies also use labelled radio groups. The shared `RadioChoices` component gives each instance a unique group name, wraps desktop options, and stacks them below 720px. Workspace and image tag matching both use its segmented variant to show All and Any side by side with native radio keyboard behavior. Card-saving policies start unselected on each opening and require an explicit choice before saving. Per-card export rows retain compact dropdowns.

Keep dropdowns for workflow node mappings, size presets, and aspect ratios, where the available choices can vary or take up too much space. When reusing a reference, keep the adaptive card picker so users can compare target cards by thumbnail and search larger boards. Keep the startup page and default export format dropdowns because users rarely change these settings and radio groups would take up more space. The theme dropdown also fits the limited space in the header.

## Main component map

[App](../frontend/src/Workspace.tsx) coordinates workspace state and the overall shell. The gallery, generation history and card editor are separate components; [useProjectLifecycle](../frontend/src/features/projects/useProjectLifecycle.ts) coordinates project navigation and refreshes.

Preservation, recovery, folder and asset dialogs share [dialogFocus](../frontend/src/shared/dialogFocus.ts) for Tab and Shift+Tab navigation. Dialogs with a fixed initial control can use `useDialogFocus` to focus it and restore the opener. Escape handling and focus after asynchronous loading remain specific to each dialog.

| Area | Components | Responsibility |
| --- | --- | --- |
| Shell and character navigation | [App](../frontend/src/Workspace.tsx), [ThemeModeButton](../frontend/src/features/settings/ThemeModeButton.tsx), [CharacterLibrary](../frontend/src/features/projects/CharacterLibrary.tsx), [FolderBrowser](../frontend/src/features/projects/FolderBrowser.tsx) | Header, quick theme switching, sidebar, character navigation, references, workspace tabs and folder filtering/membership. In the Asset Gallery, the compact folder filter and folder actions sit below the title and toolbar, above the cards. |
| Generation board | [GenerationControls, VersionHistory and PromptPreview](../frontend/src/features/generation/GenerationControls.tsx), [RunAllButton](../frontend/src/features/generation/RunAllButton.tsx), [CardOptions](../frontend/src/features/cards/CardOptions.tsx), [SelectedCardActions](../frontend/src/features/cards/SelectedCardActions.tsx), [ArchivedCards](../frontend/src/features/cards/ArchivedCards.tsx) | Run and edit cards, upload a new image version or expand the current image from the generation confirmation, inspect versions and prompts, perform card and bulk actions, restore archived cards. |
| Card settings | [CardEditor](../frontend/src/features/cards/CardEditor.tsx), [SizeControl](../frontend/src/shared/SizeControl.tsx), [CardModelInfo](../frontend/src/features/cards/CardModelInfo.tsx), [CardAvailabilityNotice](../frontend/src/features/cards/CardAvailabilityNotice.tsx), [SavedCardSettings](../frontend/src/features/cards/SavedCardSettings.tsx) | Model information, availability, parameters and reusable settings editing. |
| Card libraries | [SavedCards](../frontend/src/features/cards/CardLibraries.tsx), [SavedCardEditor and SavedIndicators](../frontend/src/features/cards/SavedCardEditor.tsx), [LayoutTemplates](../frontend/src/features/cards/LayoutTemplates.tsx), [PrimitivePresets](../frontend/src/features/cards/PrimitivePresets.tsx), [PresetUpdate](../frontend/src/features/cards/PresetUpdate.tsx) | Save, reuse and edit card definitions, templates and generation presets. |
| Assets and provenance | [ImageViewer](../frontend/src/features/assets/ImageViewer.tsx), [GenerationDetails](../frontend/src/features/generation/GenerationDetails.tsx), [AssetUsage](../frontend/src/features/assets/AssetUsage.tsx) | View and manage images, inspect prompts/metadata and show use as input or result with structured latest/previous reference lists, run statuses, versions and timestamps. Gallery image menus offer confirmed permanent deletion. |
| Export | [ImageExport and CardExportOptionsDialog](../frontend/src/features/assets/ImageExport.tsx), [ProjectExport and ProjectExportDialog](../frontend/src/features/projects/ProjectExport.tsx) | Download individual images or project assets and configure export options. |
| Studio settings | [StudioSettingsForm](../frontend/src/features/settings/StudioSettingsForm.tsx), [ModelManager](../frontend/src/features/settings/ModelManager.tsx), [LanguageSettings](../frontend/src/features/settings/LanguageSettings.tsx), [ThemeSettings](../frontend/src/features/settings/ThemeSettings.tsx), [DeveloperToolsDialog](../frontend/src/features/settings/DeveloperToolsDialog.tsx), [DeveloperSamples](../frontend/src/features/settings/DeveloperSamples.tsx) | Model preferences (with visible counts, active-filter summaries, semantic statuses, progressive disclosure for alias and capabilities, and sticky save actions in [model-manager.css](../frontend/src/styles/model-manager.css)), language, detailed appearance customization and developer tools. The [workflow](../frontend/src/features/settings/WorkflowEditor.tsx) and [token](../frontend/src/features/settings/TokenEditor.tsx) editors are separate components with focused stylesheets. |

## Layout and responsive behavior

- The saved-card **Add to** button shows the full character name when it fits. A shortened name must show at least five non-space characters and half the first name, and distinguish the destination from other characters. Otherwise the button reads **Add to character**. Its tooltip and accessible name retain the full destination.
- The sidebar lists up to three recent characters. The active character keeps a slot when other sessions open newer characters. **View all** opens the full library.
- **Character sidebar order** in Studio settings controls the visual and keyboard order across characters. The layout icon beside the library heading opens a list with the saved choice checked. **Reference images first** places Source image and Additional references above **Profile and instructions**. **Instructions first** moves the text editor above both. **Hybrid** (default) places it between them. The preference leaves generation prompts unchanged. A right-aligned text button above the sections shows **Collapse all** when any section is open and **Expand all** otherwise. Desktop and mobile keep separate expansion preferences.
- The three sections share the library heading typography, a 20px inset below the divider and 16px before the content. On desktop they start expanded. The browser remembers each section separately for desktop and mobile. Empty slots are compact upload rows. Attached images show thumbnails with replace and remove actions. The Additional references header shows the shared total including the source, even when collapsed. Replacement controls identify both the image role and filename.
- Collapsed sections show the source thumbnail or an available upload action, additional thumbnails in role order, and the names of populated text fields. Blank or whitespace-only fields are omitted. The nested Character profile summary covers only Description and Personality.
- Desktop uses an 88px header, a 272px sidebar and a flexible main region. At 1050px the sidebar narrows to 230px and the toolbar stacks.
- At 720px the shell becomes vertical, the generation grid becomes one column, and tabs scroll horizontally. All characters have the same mobile sidebar. Profile and instructions starts open, with Character profile collapsed. Both reference sections start closed unless the order is Reference images first, which also opens Source image. Mobile and coarse-pointer layouts place 44px replace and remove controls below each thumbnail. The home sidebar has additional feature-specific behavior in [home-sidebar.css](../frontend/src/styles/home-sidebar.css).
- The current generation grid uses `repeat(auto-fit, minmax(min(100%, 300px), 1fr))` with a `clamp(20px, 2vw, 36px)` gap outside the mobile override. Gallery cards use an auto-fill grid with a 270px minimum. Feature-specific breakpoints also exist at 600px and 560px.
- Main layout rules are in [style.css](../frontend/src/styles/style.css), with later card overrides in [generation-cards.css](../frontend/src/styles/generation-cards.css). These are observed breakpoints, not a centralized breakpoint scale.

## Localization and maintenance notes

Interface strings use i18next via [i18n.ts](../frontend/src/i18n/i18n.ts) and the [English catalogs](../frontend/src/locales/en/); diagnostics have a separate catalog. Formatting helpers handle localized numbers, dates and lists, while user-authored text and provider output remain verbatim.

The semantic palette and shared theme tokens cover common styles; many values and dialog interactions remain distributed across global and feature styles/components. Any future extraction into shared primitives should preserve existing behavior and verify each feature's keyboard, focus and responsive states rather than assuming the same CSS class implies the same interaction.

## Image gallery organisation

The workspace shows active tag filters and a clear action above results when the filter panel closes. This summary follows the filter across Generation Cards, Saved Cards, Asset Gallery and all-section search.

The Asset Gallery tab counts outputs, finished images and standalone source uploads. The toolbar count reflects the active folder and search filters. It groups folder controls, view mode, selection, tag management and upload. Applied tag filters remain visible with a clear action after the filter panel closes. Bulk controls appear after selection. Folder-hidden selections participate in bulk actions, while search and tag filters exclude hidden images. The status message distinguishes these cases and lets users clear hidden selections. Compact gallery rows put expandable details beneath the thumbnail and title, with the full filename in the accessible disclosure label. Assigned tags appear between the folder and tag actions.

The generation board groups the visible card count and creation action above view, tag, selection and run controls. Both views keep status and tags visible. Narrow list rows place tags and expandable controls below the thumbnail and title so generation actions use the full row.

The generation board and character gallery offer cards and compact list views. List rows retain selection and primary item actions alongside a thumbnail and title; a details disclosure provides the remaining controls. Gallery selection checkboxes overlay the top-left of each image, matching generation cards. The gallery toolbar can select or deselect every image currently visible under its search, tag filters and folder view while preserving selections hidden by those filters. Each image also has a tag action that opens a dialog for changing its tags individually. The dialog remains open if an edit filters the image out; on close, focus returns to the image action when available or to the gallery workspace otherwise. Workspace search cycles between names, tags, and either. Its filter button opens a popover beneath the search bar, with tag controls available for tagged sections and cross-section searches. Advanced Boolean rules open in a dialog and can filter cross-section results. During tag search, “No other tags” excludes tags that do not match the query. The **Tags** action in each toolbar opens the shared **Manage tags** dialog. The gallery opens **Images**, the generation board opens **Cards**, and the saved library opens **Saved cards**. The Saved cards tab counts the latest revisions of unarchived saved cards across all characters, independent of filters. Confirmed removal creates a new revision for each affected saved card and leaves existing board copies and earlier revisions unchanged. The Cards tab lists and removes tags on the current character’s generation cards. The gallery toolbar's split bulk-action button opens tagging by default; its menu offers downloads, deletion, and clearing the selection. Contextual bulk-tagging controls appear when images are selected. Cross-character image search remains available separately from the sidebar, with its own batch-tagging controls. Folder filtering and existing asset actions remain part of the gallery.

Linked character controls use the existing bordered surface, form controls and
semantic theme colors. In the workspace sidebar they show the source,
instruction provenance, freeze/reset actions, confirmed override clearing,
detachment and restoration of hidden inherited items. Inherited cards expose a
compact expandable field-provenance control. On narrow screens the linked
character's reference and instruction controls remain available above the board.
