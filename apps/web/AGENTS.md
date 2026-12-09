# apps/web — agent rules

This is the replacement VinDevs OS frontend: Next.js (App Router) + Tailwind v4.
During the migration, the local preview can route pages that still use Express
to the legacy renderer.

## Before any UI change

**Read `DESIGN.md` at the repository root first. Every time, not once.**

Then: consume the tokens in `design/system.css`, and keep `design/preview.html`
open as the visual reference. If what you are building does not look like it
belongs on that page, the component is wrong, not the system.

Serve the reference with the `design-system-preview` config in
`.claude/launch.json`. It measures its own contrast and prints a pass/fail
table; if you changed a colour token, reload it before believing yourself.

## The one architectural rule

**Never import from `@/services`, `@/utils/prisma`, or anything that touches
VinDB.**

VinDB is a single-writer, in-process database: `FallbackDatabase` holds every
record in process memory with dirty-row tracking and write-behind persistence.
A second Node process importing the services layer would hold a divergent copy
and race the Express process's shard writes. There is no lock that saves you.

This app reads and writes **only** over HTTP, against the Express API on the
origin configured for the proxy. Server components fetch with the incoming
session cookie forwarded; they do not resolve sessions themselves.

Specifically:

- Page data comes from `/api/view/<path>`, which returns a typed view model.
- Mutations go to the existing `/api/**` endpoints.
- Permission gates are evaluated **server-side, in the loader**, and arrive as
  part of the view model. Never re-implement a gate in the React tree — that
  turns an access control into a cosmetic one.
- Auth cookies are issued by Express. This app reads `vindevs_session` and
  forwards it; it never sets or clears it.

## URL parity

Every path the old Express page layer served must resolve here, unchanged.
Thousands of absolute links have been posted into Discord embeds and DMs. A
redesign is not a reason to move a URL.

## House conventions

- No native `alert` / `confirm` / `prompt` — use the dialog primitive.
- Use the select primitive in `design/system.css` and `design/select.js` for dropdowns.
- No `title=` on icon-only controls — use the tooltip primitive.
- Spacing is 4/8/12/16/24/32/48 only (`p-1 p-2 p-3 p-4 p-6 p-8 p-12`).
- Use the `DESIGN.md` radius tokens: 3px for badges and nested rows, 4px for controls, and 6px for panels and overlays. Avatars and status dots are round.
- Every control ships default/hover/focus-visible/active/disabled/loading.
