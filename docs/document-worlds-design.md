# Document Worlds, the VinDevs document experience

Design spec for the rebuilt document creators (workspace + staff). This is the
source of truth for `/workspaces/documents`, the `doc-world` client engine,
and the staff document surfaces that reuse it.

## Thesis

Not an editor. A place where ideas live. Every document is a small world: it
has a type that shapes its tools, an atmosphere that shapes its light, a
spatial canvas where thoughts are objects, and an AI teammate that works
inside the surface. The controls stay familiar (product register: earned
familiarity); the structure is what's new.

Scene sentence that forces the theme: a developer at midnight, one monitor,
Discord on the other screen, opens a game-design doc to think. The room is
dark; the surface must be darker than their thoughts are loud. Dark-first,
with one deliberately light atmosphere (Paper Desk) for daylight writers.

## Architecture (three layers)

1. **Ambient layer** (`.dw-atmosphere`), fixed, behind everything. Pure CSS
   scenes: gradient light, sparse animated particles, vignette. Never
   interactive, never louder than 6% opacity motion. Respects
   `prefers-reduced-motion` (static gradient only).
2. **World layer** (`.dw-stage`), the document itself, in one of six views.
   Blocks are objects with both a linear order and a spatial position.
3. **Chrome layer**, floating panels: top pill bar (title, view switcher,
   status), living sidebar (home), AI dock, command palette, slash menu.
   Chrome fades to 0 while typing (reappears on pointer move / Escape).

## Data model (one source, many views)

`WorkspaceDocument` gains: `docType`, `atmosphere`, `blocksJson`, `pinnedAt`.
`blocksJson` (JSON-in-String, VinDB-safe) holds:

```jsonc
{
  "v": 2,
  "view": "doc",                    // last active view
  "camera": { "x": 0, "y": 0, "z": 1 },
  "blocks": [
    {
      "id": "b_x7k2m9",             // client nanoid, ^b_[a-z0-9]{4,12}$
      "type": "text",               // text|heading|todo|code|sticky|callout|quote|table|image|embed|divider|frame
      "html": "<p>…</p>",          // sanitized rich text (server allowlist)
      "meta": { },                   // per-type: lang, checked, status, color, level, date, url, title
      "order": 0,                    // linear position (doc/outline view)
      "x": 0, "y": 0, "w": 480      // canvas position (canvas view)
    }
  ],
  "edges": [ { "from": "b_a", "to": "b_b", "label": "" } ],
  "mentions": [ { "kind": "doc", "id": "…", "title": "…" } ]
}
```

Legacy docs (HTML `content`, no blocks) are converted client-side on first
open: top-level elements become ordered text blocks; nothing is lost. On
save the server re-renders blocks → sanitized HTML into `content`, so SSR
fallback, summaries, and search keep working. The server validates blocks
(type whitelist, count ≤ 600, html ≤ 40k/block via the existing allowlist
sanitizer, numeric clamps on x/y/w/order).

## Document types (no blank page, ever)

Creating a document means choosing what kind of thinking it is. Twenty types,
each = icon + tagline + seed blocks + default view + suggested atmosphere:

Brainstorm (canvas, stickies) - Meeting (doc, agenda+decisions+actions) -
Research (doc, sources rail) - Story (doc, reading measure) - Project Plan
(board, Now/Next/Later) - Game Design (canvas, pillars+loop frames) - Script
(doc, mono dialogue) - Study Notes (outline) - Company Wiki (doc, TOC on) -
Journal (doc, dated heading) - AI Conversation (doc, alternating AI blocks) -
Knowledge Base (outline) - Mind Map (canvas, radial seed + edges) -
Whiteboard (canvas, empty space + one sticky) - Technical Doc (doc, code
blocks) - Marketplace Listing (doc, listing skeleton) - Portfolio (doc) -
Contract (doc, terms sections) - Proposal (doc) - Changelog (doc, dated
entries).

The type stamps `docType`, transforms defaults, and seeds 3–8 blocks with
real scaffolding (never lorem). Type is changeable later (palette command).

## Views (same blocks, six lenses)

- **Document**, linear column, 68ch measure, drag-handle reorder, TOC rail.
- **Canvas**, infinite pan/zoom (pointer + wheel + pinch), blocks as
  draggable objects, edges as cubic bezier SVG, marquee select, dot grid.
- **Outline**, heading tree, collapsible, densities for study/wiki types.
- **Board**, todo blocks grouped by `meta.status` (To do / Doing / Done),
  drag between columns; other blocks collapse into a "Notes" column.
- **Present**, heading-delimited sections (or canvas frames) as fullscreen
  slides; arrows/click advance; Escape exits.
- **Read**, chrome gone, generous leading, for consumption not editing.

View switcher is a segmented pill in the top bar; the engine re-projects the
same block array, animating blocks between layouts (FLIP, 220ms ease-out).

## Atmospheres (ten, three premium)

CSS-only scenes on the ambient layer: Minimal (default; canvas token as-is) -
Library (warm amber lamplight, dust motes) - Cyber Lab (blue grid horizon) -
Command Center (near-black, faint scanline sweep) - Coffee Shop (sepia
window light) - Forest Cabin (deep green, slow leaf shadows) - Night City
(indigo, distant bokeh) - Paper Desk (light! warm paper, dark-text mode) -
Modern Office (cool daylight gradient) - **Luxury Office (gold-trimmed,
premium)**, Luxury, Night City, Forest Cabin are premium-gated (gold lock,
consistent with gold=premium rule). Optional ambient sound per atmosphere:
procedural WebAudio (rain, room tone, café murmur approximations), default
off, toggle in the atmosphere picker.

## AI teammate ("Astral")

A dock on the right edge, not a popup: collapsed it is a single quiet button;
expanded it is a panel that reads the document. Actions: Continue writing -
Improve selection - Summarize - Extract tasks (creates todo blocks) - Outline
→ plan - Ask about this doc. Results stream into real blocks marked
`meta.ai=true` (accent left-glow on hover, "Astral" attribution in the block
inspector, never a side-stripe border). Server: `POST
/api/workspaces/documents/ai` routed through the existing model pools; if no
provider is configured the dock says so plainly and hides actions.

## Knowledge graph

`@` in any text block opens mention search (own docs, workspaces, marketplace
listings). Mentions render as chips, land in `blocksJson.mentions`, and are
mirrored to KnowledgeGraphService so the 3D knowledge world grows as you
write. The doc home shows a "Connected" rail (docs sharing mentions).

## Home ("the desk", replaces the doc list)

Left: living sidebar, Pinned, Recent, Drafts, Quick note (one-keystroke
capture), Connected. Center: the type constellation (create flow) above the
document shelf (rows grouped by type with real summaries and time). AI
suggestions surface as one quiet row ("Pick up where you left off") derived
from unchecked todos + stale drafts, not a feed. Empty state teaches: it IS
the type picker.

## Interaction quality bar

- Cmd/Ctrl+K palette everywhere: switch view, set atmosphere, insert block,
  run AI action, jump to doc, change type.
- `/` slash menu for blocks. Autosave 900ms debounce, status pill (Editing →
  Saving → Saved) with save-failure retry. Cmd+S forces save.
- Chrome fade-while-typing; Escape always restores.
- Motion: 150–250ms ease-out-quart; FLIP for view changes; no layout-prop
  animation; `prefers-reduced-motion` honored everywhere including canvas
  inertia and atmosphere motes.
- Full keyboard states on every control; focus-visible rings in accent.

## Collaboration (honest scope)

Per-block comments (stored in block meta, resolved flag), share/export
(Markdown), Present mode for walkthroughs. No fake live cursors: real
multiplayer needs socket infra this stack doesn't have; the UI never
pretends otherwise. (Future: presence via the chat poll pattern.)

## Staff/standalone document product

The `/documents` product (DocumentService: sections, revisions, comments,
permissions, export) keeps its data and API; its editor surface is replaced
by the same doc-world engine via an endpoint adapter (engine boots from a
`data-dw-config` JSON payload declaring endpoints + capabilities). Staff
docs enable the Contract/Proposal/Wiki types by default and disable
atmospheres' premium gate (staff tools aren't upsell surfaces).

## Files

- `public/ux/doc-world.js` + `public/ux/doc-world/*.js` (ES modules: core,
  views, canvas, ai, atmosphere, palette)
- `public/ux/doc-world.css` (all `.dw-*` classes; consumes shell tokens)
- `src/routes/workspaces/documents/{index,[docId]}.ts` (rebuilt)
- `src/routes/api/workspaces/documents/*` (save/blocks/ai/list)
- `src/services/WorkspaceDocService` (blocks validation, blocks→HTML,
  pin/type/atmosphere)
- `prisma/schema.prisma` WorkspaceDocument: `docType`, `atmosphere`,
  `blocksJson`, `pinnedAt` (all optional-with-default; VinDB-safe add)
