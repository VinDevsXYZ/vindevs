> ARCHIVED 2026-11-22. This documents the pre-Next.js token language (the
> render.css → design-system.css → vd-console.css → dev-os.css cascade) that
> the frontend rebuild replaces. Kept only so the meaning of the old accent
> and semantic roles is recoverable. The live rulebook is DESIGN.md at the
> repository root.

# DESIGN.md, VinDevs Developer OS

Token source of truth: `public/ux/shell/dev-os.css` (final layer of the
cascade render.css → design-system.css → vd-console.css → dev-os.css).
Consume these custom properties; never restate raw values in page CSS.

## Color (OKLCH, dark-first)

- Canvas: `--ds-canvas` oklch(14.5% 0.012 252); raised oklch(17.5% 0.014 252)
- Surface: `--ds-surface` oklch(20% 0.015 252); hover 23%; selected
  oklch(26% 0.045 258)
- Borders: `--ds-border` oklch(33% 0.018 252 / .66); strong 47%/.72
- Text: `--ds-text` 96%; `--ds-text-muted` 77%; `--ds-text-subtle` 65%
- Accent (electric blue, the ONLY accent): `--ds-accent` oklch(63% 0.19 260);
  hover 68%; ink `--ds-accent-ink` 98%
- Semantic: `--ds-success` emerald oklch(72% .13 162), `--ds-warning` amber
  oklch(80% .13 80), `--ds-danger` soft red oklch(70% .15 24)
- Gold = premium only. Never use gold for generic emphasis.
- Legacy aliases (`--bg-*`, `--accent-*`, `--radius-*`, `--shadow-*`,
  `--text-*`, `--border-*`) are re-pointed to this language; safe to consume.

## Typography

- Display + body: SF Pro system stack (`--font-display`, `--font-sans`).
- Mono for data/code: `--font-mono` (SF Mono / JetBrains Mono stack).
- Product register: one family, fixed rem scale, ratio ~1.2, weight contrast
  600/500/400. Prose measure 65–75ch.

## Space & shape

- `--surface-padding: clamp(20px, 1.8vw, 26px)`, `--surface-gap:
  clamp(16px, 1.5vw, 20px)`.
- Radii via legacy aliases (`--radius-*`). Rounded, not pill-shaped, on
  containers; controls ~8–10px.

## Elevation & depth

- Layered slate surfaces + soft shadows; borders lighten one step per layer.
- Glass (`--bg-glass`) is rare and purposeful (floating panels over canvases).

## Motion

- 150–250ms, ease-out (quart/expo). Motion conveys state: selection, save,
  reveal, drag. No page-load choreography, no bounce.
- Respect `prefers-reduced-motion`.

## Theming rules

- `data-hype-theme` is always present; default theme is `"simplistic"` (the
  Developer OS look). New pages style at plain class specificity and inherit;
  premium hype themes override canvas/gradients and must keep working.
- Focus mode: `[data-focus-mode="true"]` strips chrome tokens; don't fight it.

## Component vocabulary

- Primary action: `.apply-button.button-primary` (accent fill).
- Section shells provide the rail + top bar (`renderWorkspaceOs` in
  `src/routes/workspaces/_shell.ts`); bump `SHELL_ASSET_VERSION` /
  `WORKSPACES_ASSET_VERSION` when shell CSS/JS changes.
- States required on every control: default/hover/focus-visible/active/
  disabled/loading. Skeletons over spinners; empty states teach.
