# JFLO Hub design system

The player hub, sign-in, staff dashboard and hosted-game controls share one pink-and-charcoal system. Game artwork, race canvases and gameplay effects can keep their game-specific presentation.

## Source of truth

- `src/platform/public/tokens.css` owns shared color, type, spacing, radius, focus and motion values.
- `src/platform/public/base.css` loads the existing locally hosted Oswald and Nunito fonts and provides accessible element defaults.
- Player pages import these through `hub.css`. Game-entry pages import them through `theme.css`. Staff styles import them into the Vite build. Standalone game chrome uses its adapter after the game's original stylesheet.
- Page-specific semantic colors belong in a declared token block. Reuse shared tokens before introducing another value.

## Brand and type

Keep the existing JFLO crown, pink accent and supplied game artwork. Use charcoal surfaces and light text. Reserve pink for primary actions, active navigation and useful emphasis. Avoid neon glows, decorative status lights and gradient panel fills.

Use Oswald 700 for the JFLO wordmark and page titles; Nunito 400/700 for body text, section titles, buttons, labels and data. Body text is at least 16px and functional labels are at least 14px. Text on pink uses the shared dark accent-ink token. Headings use one style and color throughout.

## Components

- Primary actions: pink fill, dark text, shared control radius.
- Secondary actions: charcoal or transparent, light text, a visible neutral edge.
- Controls: 44px minimum target, immediate focus-visible outline, distinct hover/active/disabled states.
- Panels: one calm surface and the shared card radius; avoid enclosing another bordered panel within them.
- Statistics: tabular figures, restrained labels and rules instead of separate glowing cards.
- Inputs: a contrasting edge, readable placeholder and visible label. Preserve existing IDs, names and validation behavior.

## Layout

Retain the existing route and permission structure. The player hub uses the grouped navigation sidebar, search, account menu and notification link. On phones, the navigation opens from the existing menu control and search remains available. Keep the same spacing scale and centered content caps across surfaces.

Make real game actions visible beside or beneath their artwork. Do not expand one game image to fill the available desktop width at the expense of its title and action. Keep empty states truthful; do not add fake games, activity, prizes, results or metrics to fill a layout.

## Accessibility and motion

Maintain readable contrast, keyboard focus, visible state text and reduced-motion support. Decorative icons are hidden from assistive technology. A race's functional animation is part of gameplay, while app navigation and forms remain calm. Never use color alone to distinguish readiness, errors or completion.

## Preservation

Styling changes must retain sign-in, game links, admin permissions, profile forms, notification controls, data calls and script hooks. Keep game logic and server behavior separate from visual changes. Existing events, results, terms and user-entered content are not rewritten for visual convenience.
