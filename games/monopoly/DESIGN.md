# JFLO Estates visual implementation

The visual authority is SPEC.md, ref/jflo-live-lobby.png, and ref/jflo-live-styles.css. The supplied design-system master guides usability; its suggested purple palette and display fonts do not apply.

- Background #0b070b; pink radial lighting and faint 54px grid.
- Panels: linear-gradient(145deg,#1d0e19e6,#0a070be6), 25px radius, border #ff8fc057, inset border and offset ambient shadow.
- Pink accents #e0568f and #ff8fc0; white headings; body #bba4b0. Primary actions use dark plum text over pink for contrast.
- Arial/system sans interface; Georgia italic for card backs and deed names. Use jflo-logo.png with preserved proportions.
- Desktop board and 330px sidebar; single-column layout below 900px. All addresses also available as a full-size list for phone use.
- Token shapes use authored inline SVG. Board building marks use CSS blocks and the SVG crown.
- Visible focus rings, themed inputs/selection, native modal focus management, and reduced-motion overrides.

Browser screenshot review remains unverified: sandbox restrictions prevented Chrome from starting. The rules engine was exercised with sanity.cjs.
