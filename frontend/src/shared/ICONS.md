# Application icons

Import icons from `./icons`, never directly from an icon library. `icons.tsx` is
our application-wide icon interface and default theme. The exported names are
stable slots (including `Tag` for tag-management controls); to change themes,
replace their implementations or map them to equivalents in this file. Keep
the existing React component props working, including `size`, `className`, SVG
attributes, and accessibility attributes. Adapt another library here if needed,
so screens do not need to change. The glyph slots in the same file cover the
close, add-card, drag and reorder controls and preserve their existing appearance.

The native select arrow is the CSS-only icon: its theme value lives in
`icons.css` as `--icon-select-arrow`. Replace that value along with the component
slots when changing themes. Native browser controls such as checkboxes and
`details` markers remain browser-rendered, rather than application artwork.

Icons inside named controls are decorative; keep the accessible label, keyboard
behavior, and sizing on the control when changing an icon. When adding an icon,
add a slot to the interface and import it from there. ESLint rejects direct
Lucide imports outside the theme. Run the frontend tests and check representative
screens at desktop and mobile widths when changing a theme.
