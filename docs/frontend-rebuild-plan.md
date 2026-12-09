# Frontend rebuild plan — Express SSR → Next.js + Tailwind

Status as of 2026-11-24. The preview serves 34 Next.js pages. The matching Express pages remain available while their workflows are verified. The migration started on 2026-11-22.

Goal: delete the entire hand-rolled frontend (string-template SSR + 25 stylesheets +
31 vanilla client bundles), keep the Discord bot, the services layer and VinDB
untouched, and rebuild every page in Next.js + Tailwind against a downloaded
design system (DESIGN.md + system.css), per the Uiverse workflow.

---

## 1. What exists today

| Layer | Files | Lines | Fate |
| --- | ---: | ---: | --- |
| `src/services/**` (domain logic) | 388 | 121,891 | **Keep, untouched** |
| `src/routes/api/**` (JSON) | 309 | 39,564 | **Keep + extend** |
| `src/commands`, `interaction-handlers`, `listeners` (Discord) | 140 | 23,939 | **Keep, untouched** |
| `src/routes/**` non-API (HTML pages) | 193 | 93,321 | **Delete + rewrite** |
| └ of which routable URLs / shared `_` modules | 179 / 14 | — | — |
| `src/utils/render.ts` (SSR shell) | 1 | 15,364 | **Delete** (salvage ~5 helpers) |
| `public/ux/**/*.css` (25 sheets) | 25 | ~72,300 | **Delete** |
| `public/ux/**/*.js` (31 bundles) | 31 | ~44,000 | **Delete + rewrite as React** |

Deletion total: **≈ 225,000 lines.** Backend untouched: **≈ 186,000 lines.**

One fact makes this tractable and one makes it more work than it first looked:

- **The page layer is *almost* read-only — 26 routes are not.** Corrected in
  Phase 0: the original check grepped for `export POST|PUT|PATCH|DELETE`, which
  cannot match the actual syntax (`export async function POST`) and returned a
  false zero. The real count is **26 page files exporting a `POST` handler**
  (no PUT/PATCH/DELETE anywhere in the page layer). Phase 2 refined this
  further: **21 of the 26 carry logic**, and the other 5 are redirect shims
  under `/staff` with nothing to port (§11). These are
  POST-redirect-GET form handlers and they call straight into the services:
  `registerOrgCredential`, `acceptPendingMembership` /
  `declinePendingMembership`, `updateSessionActiveOrg`, the whole
  `/organizations/:slug/*` settings surface, `/staff/setup`, `/staff/quota`,
  `/staff/punishments`, `/network/apply`, `/vinauth/{login,register,reset}`,
  `/login/logout`. **Deleting the page layer therefore does delete write
  paths**, and Phase 2 has to port them, not just the loaders — see §6.
  Everything else (151 of 179 routable pages) is GET-only.
- **The Discord bot does not import the renderer.** Zero files under
  `src/commands`, `src/listeners`, `src/interaction-handlers` import
  `utils/render`. Only 7 backend files touch it at all (§4).

---

## 2. The constraint that decides the architecture

**VinDB is a single-writer, in-process database.** `FallbackDatabase`
(`src/utils/fallbackDatabase.ts`, 4,264 lines) holds every record in process
memory with dirty-row tracking and write-behind persistence to `.vindb` shard
files; `VINDB_FORCE_LOCAL_ONLY` defaults to on. Two Node processes importing
`@/services/**` would each hold a divergent in-memory copy and race each other's
shard writes.

**Therefore: the Next.js app must never import the services layer.** It talks
to the existing Express process over HTTP, exactly like any external client.
This is non-negotiable and it shapes everything below.

### Target topology

```
                    ┌──────────────────────────────────────┐
  Cloudflare  ───▶  │ Next.js (apps/web)        :3001      │  ← new front door
                    │  - all pages, RSC + Tailwind         │
                    │  - /api/* reverse-proxied to Express │
                    └──────────────┬───────────────────────┘
                                   │ HTTP + forwarded session cookie
                    ┌──────────────▼───────────────────────┐
                    │ Express + Sapphire (src/)   :3000    │  ← unchanged process
                    │  - JSON API, auth/OAuth, SSE, OG     │
                    │  - Discord gateway, 388 services     │
                    │  - sole VinDB writer                 │
                    └──────────────────────────────────────┘
```

Express stays the sole owner of VinDB, the Discord gateway, OAuth cookie
issuance and Playwright/resvg image rendering. Next.js becomes the only thing
that emits HTML.

Rejected alternatives, briefly:

- *Next in the same process via a custom server* — Next's dev server and build
  pipeline want their own process lifecycle; bolting it onto the Sapphire boot
  path fights the Startup Sentinel supervisor for no gain.
- *Express stays the front door, Next behind it* — adds a hop to every page
  request and keeps the Express router as the thing that must be edited for
  every new route.
- *Port the services into Next too* — that is a rewrite of 186k lines of
  working backend, and it orphans the Discord bot.

---

## 3. The design system (Uiverse workflow)

The Uiverse method is deliberately small, and it is the whole point of the
reference link:

1. Pick a system and download it. You get **5 files**: `DESIGN.md`,
   `system.css`, `html/preview.html`, a logo, and the fonts.
2. `DESIGN.md` goes at the project root; `system.css` is imported **once** for
   the framework.
3. Tell the agent to read `DESIGN.md` and build against the system's colors,
   typography, spacing and component patterns, using `preview.html` as the
   visual reference.
4. **Re-read `DESIGN.md` before every UI change**, enforced through the project
   rules file so new screens inherit the same decisions.

Mapping that onto this repo:

- The current root `DESIGN.md` documents the *old* token language (the
  `render.css → design-system.css → vd-console.css → dev-os.css` cascade,
  `--ds-*` OKLCH tokens). It is replaced wholesale by the downloaded system's
  `DESIGN.md`. Keep a copy at `docs/design-system-legacy.md` only as a record of
  what the old accent/semantic roles meant.
- `system.css` lands at `apps/web/app/system.css`, imported once in the root
  layout. With **Tailwind v4** the `@theme` block reads straight from the
  system's custom properties — no `tailwind.config.js` token duplication, no
  restating raw values.
- `html/preview.html` is kept in `apps/web/design/` as the visual reference the
  agent diffs against.
- A `CLAUDE.md` / `AGENTS.md` rule in `apps/web/` makes "read DESIGN.md first"
  binding for every future UI task.

### Which system — and the free-to-use problem

Checked the catalog on 2026-11-22. **Nothing on Uiverse Design is verifiably
free.** All 30 systems the browse page lists carry a `Premium` badge, every
detail page is walled behind "Create a free account or sign in to view and
download", and the collection is sold as one lifetime bundle at **$34.99**
(50% off $644). The counter reads "30 of 56" and the remaining 26 do not load
without an account, so there may be free systems in the tail — the how-to page
claims "free systems have the same files on their detail page" — but that
cannot be confirmed without signing in, and signing in is yours to do.

So there are two routes.

**Route A — free, and the recommendation.** Build the system ourselves in
exactly the Uiverse shape (`DESIGN.md` + `system.css` + `preview.html`, agent
reads DESIGN.md first), but source the foundations from genuinely free,
measured libraries instead of a bought look:

- **Radix Colors** (MIT) for the palette. Twelve-step scales with defined
  roles per step — step 1–2 app background, 3–5 component backgrounds, 6–8
  borders, 9–10 solid fills, 11 low-contrast text, 12 high-contrast text — with
  a mirrored dark scale and an alpha scale for overlays. Contrast behaviour is
  a property of the step, not something we re-derive per screen, which is
  exactly what the vault's "lightness sets hierarchy, chroma draws attention"
  rule asks for. It also gives VinDevs what a bought system would have to be
  bent to provide: a blue accent scale, emerald/amber/red semantic scales, and
  a gold scale for premium, all contrast-matched to each other.
- **Radix Primitives** or **Base UI** (MIT) for unstyled, accessible behaviour
  — dialog, tooltip, popover, tabs, select, toast. `VinDialog` and `VinTip`
  get rebuilt on these, which fixes the focus-management and
  escape/outside-click gaps the hand-rolled versions have.
- **SF system stack** for type, which the repo already standardized on — zero
  webfont payload, and the display-weight calibration work from the SF switch
  is retained.

This is free, it is not the shadcn default that makes every product look the
same, and it keeps the existing brand (electric blue accent, gold premium)
rather than importing someone else's.

**Route B — $34.99, if you want a bought look.** Best fits in the catalog, in
order:

1. **Nightdesk** — "graphite operations dashboard system for teams that live
   inside their numbers: dense tables, gantt timelines, and KPI panels on a
   near-black shell, with color held back for gain, loss, and progress." That
   last clause is the accent-scarcity rule already written down. Closest match
   to the Developer OS by a distance.
2. **Caliper** — strictly monochrome dark, built for developer and data
   platforms, hairline grids, one pure-white signal. Beautifully disciplined,
   but monochrome fights VinDevs' need for four semantic colors plus
   premium gold; it would need extending on day one.
3. **Savepoint** — pitch-black, built for game UI archives and studio resource
   hubs, one white action per screen. Register fits the Roblox audience.

**Cirrus, from the screenshot, is not recommended.** It is Uiverse's own
marketing example — light, pill-shaped, photographic cloud hero — and the repo
deliberately went dark-only in the Nov 9 commissions pivot.

### Non-negotiable rules carried over from the vault

These come from the Obsidian vault (`00 - Standards & Manifestos`) and survive
the rebuild regardless of which system is chosen. They are house rules that sit
*on top of* the design system, not in conflict with it.

- **8-point spacing language.** 4 / 8 / 12 / 16 / 24 / 32 / 48. No invented
  pixel values. (`03 - UI Principles & Precision Layout`)
- **Accent scarcity.** One primary accent, one primary action per view.
  Secondary actions are ghost/outline. Red is reserved for irreversible
  destruction — never for Cancel or Close. Gold is premium-only.
- **Touch targets.** 44×44 CSS px for important controls; compact 24px icon
  buttons get an expanded invisible hit area. 16px minimum from viewport edges.
- **Contrast, measured.** 4.5:1 body text, 3:1 large text and non-text state
  cues, verified against the actual composite (the premium badge sheen bug is
  the cautionary tale — measure the composite on canvas, not
  `getComputedStyle`). Review every screen in grayscale; if the primary action
  disappears, fix placement/weight before reaching for color.
- **Every control ships six states**: default, hover, focus-visible, active,
  disabled, loading. Skeletons over spinners. Empty states teach.
- **State copy is written from its consequence** (`Product UI & Writing
  Review`): blocked states name the blocker at the decision point; irreversible
  confirmations name amount, recipient and target.
- **One icon family.** Currently `streamlineIcons.ts` — port the sprite set,
  do not mix packs.
- **Motion** 150–250ms ease-out, state-conveying only, `prefers-reduced-motion`
  respected. No page-load choreography.

Two existing product rules are frontend contracts and must be re-implemented,
not dropped:

- **`VinDialog`** — native `alert`/`confirm`/`prompt` are banned; ~60 call sites
  use `window.VinDialog`. Becomes a React dialog primitive.
- **`VinTip` + `data-vd-tip`** — icon controls reveal labels on hover; native
  `title=` is banned. Nav rails use the inline variant (`data-vd-tip-inline`).

---

## 4. What breaks, and the fix for each

Seven backend files reach into the renderer. Six are trivial; one is real.

| File | Uses | Fix |
| --- | --- | --- |
| `services/FamilyService/treeImage.ts` | `escapeHtml` | Move helper to new `src/utils/html.ts` |
| `services/WorkspaceDocService/index.ts` | `escapeHtml` | same |
| `services/DocSuggestionService/index.ts` | `escapeHtml` | same |
| `routes/api/documents/_astral.ts` | `escapeHtml` | same |
| `routes/api/staff/automod/_shared.ts` | comment only | none |
| `routes/api/og/index.ts` | `escapeHtml`, `getGlobalStyles`, Playwright | **Keep a standalone OG stylesheet.** OG cards are rendered headless by Playwright and must not depend on the deleted shell. Extract a ~200-line `src/og/og.css` built from the new system's tokens. |
| `services/CommunityEventsService/access.ts` | `renderPage` | **Real rewrite.** A service currently returns a full HTML denial page. Change it to return a structured `{ allowed, reason, cta }` verdict; the API returns JSON, Next renders the wall. |

Beyond the import graph:

1. **URL parity is mandatory.** Discord embeds, DMs and `dmCard.ts` upsells have
   posted thousands of absolute links (`/marketplace/...`, `/cases/:id`,
   `/portfolios/:slug`, `/documents/:id`). Every current page path must resolve
   in Next with the same path. No redesign-driven URL changes.
2. **Auth stays in Express.** OAuth (`arctic`), cookie issuance, and the
   duplicate-cookie-variant fix in `clearSessionCookieAllVariants` are
   load-bearing (there is a documented infinite-logout bug class here). Next
   never sets `vindevs_session`; it reads it and forwards it. `/login`, `/auth`,
   `/vinauth` callbacks remain Express routes that redirect back into Next.
3. **SSE.** `api/orgs/:id/activity/stream` and `api/spectator/stream` must be
   proxied with buffering and compression disabled, or pointed at the Express
   origin directly from the browser.
4. **Asset versioning disappears.** 16 hand-maintained `*_ASSET_VERSION`
   constants and the `installPrecompressedPublicAssets` / `installPublicStaticCacheHints`
   middleware exist only to cache-bust `public/ux`. Next's content-hashed build
   output replaces all of it. (The recent 2.3MB `vintokens.svg` and
   precompression work is superseded.)
5. **CSP.** `src/middleware/security.ts` emits the page CSP including the
   YouTube hosts added for the doc-world ambience mixer. Next needs its own CSP
   in `next.config.ts` + middleware; the Express one narrows to API-only.
6. **Local-test profile switcher.** `/__local-test/state` and `/__local-test/switch`
   in `authSession.ts` stay; the bottom-left chip becomes a Next dev-only
   component.
7. **Tester program** (`testing-program.vindevs.xyz`, two launchd agents on
   :3310) serves its own HTML page — it joins the rebuild or gets pinned to the
   last pre-deletion commit. Decide explicitly.
8. **Sitemap/robots** — `sitemap.xml.ts` and `robots.txt.ts` move to Next route
   handlers so they can enumerate the new route table.
9. **Deploy.** The external host webhook builds from `Dockerfile`. It gains a
   `bun run build` for `apps/web` and a second process under the Startup
   Sentinel supervisor. Healthcheck currently probes `/robots.txt` on :3000 —
   it needs a Next-side probe too.
10. **`apps/vindevs-chatgpt-app`** has its own brand-token widget set. Out of
    scope for this pass; re-point it at the new tokens later.

---

## 5. The read-API gap — the real cost

This is the part that is easy to under-estimate. 167 of the 193 page routes
import `@/services/**` directly and query in-process. Next cannot do that
(§2), so every one of those reads needs an HTTP endpoint. The API today has
132 GET-handler files against 193 pages, and most of those GETs serve
client-side widgets, not whole pages.

**Do not hand-write 150 endpoints.** Use a mechanical two-step per page:

1. **Extract the loader.** Cut the data-fetching head of the page route into
   `src/views/<page>.ts` as `export async function load(ctx): Promise<ViewModel>`.
   Pure read, typed return, no HTML. This is a move, not a rewrite — the queries,
   gates and permission checks come across verbatim, which is what preserves
   behaviour.
2. **Expose it once.** A single `src/routes/api/view/[...path].ts` dispatches to
   the registry of loaders, applying the same session resolution and rate
   limiting the pages used. One endpoint, 193 loaders.

Next then has an exactly-typed `ViewModel` per page, shared via a generated
`.d.ts`, and the page component is a pure function of it. It also gives a free
parity harness: hit `/api/view/marketplace` before and after and diff the JSON.

The gates (`hasDiscordMarketplaceAccess`, `marketplaceGateHttpStatus`,
`emitGateImpression`, org RBAC, `staffGuard`) must be evaluated **in the
loader**, server-side, and the verdict returned in the view model. Moving a gate
into the React tree would turn an access control into a cosmetic one.

---

## 6. Sequencing — delete-first

Chosen approach: demolish early rather than strangle page by page. Eleven
phases. The ordering below is not negotiable in one respect — **Phase 2 runs
before Phase 3**. Deleting the 193 page routes deletes the only place the read
queries, permission gates and funnel instrumentation are written down; if the
loaders are not extracted first, every one of them has to be recovered from git
archaeology while the product is dark.

**Do the demolition on a `nextjs` branch and keep `main` deployed.** Delete-first
otherwise means the live site serves nothing but JSON from Phase 3 until Phase 7
lands. Branching costs nothing and is the difference between an aggressive
rebuild and an outage.

**Phase 0 — Snapshot.** Tag `pre-nextjs`. Capture every one of the 193 pages
with Playwright (already a dependency) signed-out, signed-in, and as staff, at
desktop and 375px. Dump the resolved route table to JSON. These artifacts are
the parity baseline and, after Phase 3, the only visual record of what the
product looked like. Do not skip this.

**Phase 1 — Design system in.** Per §3: `DESIGN.md` at root, `system.css` +
`preview.html` in `apps/web/design/`, `apps/web/AGENTS.md` carrying the
read-DESIGN.md-first rule and the vault's house rules. Archive the current root
`DESIGN.md` to `docs/design-system-legacy.md`.

**Phase 2 — Extract the loaders, and port the 26 POST handlers (before anything
is deleted).** Two halves, both mechanical, both prerequisites for deletion.
*Status for the routes audited in this phase. 127 of 146 HTML pages have loaders. See §11.*

*Loaders.* For each of the 179 routable pages, cut the data-fetching head into
`src/views/<page>.ts` as `export async function load(ctx): Promise<ViewModel>`
and leave the page calling it. Pure move: same queries, same gates
(`hasDiscordMarketplaceAccess`, `marketplaceGateHttpStatus`,
`emitGateImpression`, `staffGuard`, org RBAC), same order. Add
`src/routes/api/view/[...path].ts` dispatching to the registry.

*Writes.* The 26 page-level `POST` handlers (§1) have no equivalent in
`src/routes/api/**` — they are the only implementation of org registration,
invitation accept/decline, org switching, the `/organizations/:slug/*` settings
forms, `/staff/setup`, `/network/apply` and the VinAuth credential flows. Move
each into `src/routes/api/**` as JSON, keeping the CSRF middleware
(`isSameOriginSessionMutation`), the rate limiters and the redirect targets
(`safeInternalRedirect`) intact, and leave the page form posting to the new
endpoint. Miss one and the corresponding form silently 404s after Phase 3, with
no test to catch it, because no test covers the page layer.

Pages still render throughout, so this phase is independently verifiable
against the Phase 0 baseline. This is the single highest-value phase in the
plan and the one most likely to be rushed.

**Phase 3 — Demolition.** Confirm every one of the 26 ported POST endpoints
answers before deleting anything. Then delete `src/utils/render.ts` (15,364), the 193 page
route files (93,321), `public/ux/**` (~116,000 across CSS and client JS), the 16
`*_ASSET_VERSION` constants, `installPrecompressedPublicAssets`,
`installPublicStaticCacheHints`, and the `react` / `react-dom` / `three` UMD
static mounts in `main.ts`. Salvage first: `escapeHtml`, `buildAbsoluteUrl`,
`formatNumber`, `serializeJsonForScript` into `src/utils/html.ts`; a standalone
`src/og/og.css` for the Playwright OG renderer; rewrite
`CommunityEventsService/access.ts` to return a verdict instead of a page (§4).
Move `public/dreamers`, `public/assets` and uploads to the Next public dir.
Express is now API + Discord only. Typecheck and run the suite — it should pass,
since no test touches the renderer.

**Phase 4 — Scaffold and deploy.** `apps/web` as Next 15 App Router, Tailwind v4,
TypeScript, bun. Reverse proxy `/api/*`, `/__local-test/*` and the OAuth
callbacks to :3000; SSE routes proxied with buffering and compression off. Both
processes under the Startup Sentinel, both probed by the healthcheck. Ship
`/legal/terms` end to end to prove the pipeline **before** any page work — if
the host cannot run two processes, the topology is wrong and it is better to
learn that here than in Phase 7.

The locally runnable scaffold started alongside Phase 2. Next.js now renders
Terms, Privacy, Company details, organization sign-in, registration, both
password reset screens, the public network overview, directory, community
listings, and application, plus Skills and Portfolio Terms. The forms call the
existing Express endpoints, and Express still issues the session cookie.
Registration and the directory filters use the same select implementation as
the design reference. Express does not currently send reset emails, so the reset
screen directs users to support.

The preview uses `VINDEVS_BACKEND_ORIGIN` to reach Express. Set
`VINDEVS_LEGACY_FALLBACK=1` when building the preview to serve unported paths
through Express on the same local origin. The thirteen routes build as dynamic
server-rendered pages and forward the Express session when requesting view data.
The production cutover still depends on route and feature parity.

**Phase 5 — Primitives.** The component vocabulary, once, against the system:
button, input, select, textarea, card, section, hero, badge, table, tabs,
dialog (`VinDialog`), tooltip (`VinTip` + the inline rail variant), toast,
skeleton, empty state, icon sprite (port `streamlineIcons.ts`; do not mix
packs). Each with default / hover / focus-visible / active / disabled / loading.
Everything after this is cheap; nothing before it is.

**Phase 6 — App shell.** Top bar, workspace rail, profile nav, spotlight
launcher, notifications, auth state. One shell with three contexts (public /
workspace / staff), replacing the four divergent shells that exist today
(`render.ts`, `workspaces/_shell.ts`, `organizations/_shell.ts`,
`profileShell.ts`).

**Phase 7 — Public + commission surface** (~30 pages): `/`, `/marketplace/**`,
`/portfolios/**`, `/premium`, `/network`, `/help`, `/legal`, `/join`, `/login`.
Highest traffic, most Discord deep links, least interactive complexity. **This
is the merge gate** — `nextjs` goes to `main` when this phase is green against
the Phase 0 baseline.

**Phase 8 — Member surface** (~45 pages): `/profile/**`, `/workspaces/**`,
`/organizations/**`, `/cases/**`, `/tickets`, `/currency`, `/skills`,
`/shortlist`, `/claim`, `/verify`.

**Phase 9 — Staff surface** (54 files, 28,447 lines): `/staff/**`,
`/special-access/vindb`, `/scamlog`, `/appeals`. Dense, keyboard-first,
internal — lowest external risk.

**Phase 10 — Rich clients.** Each a genuine app port, not a page. Budget these
separately from everything above:
  - `doc-world.js` + `.css` — 13,576 lines. Blocks, canvas, six views,
    atmosphere mixer, Astral AI, MCP installer. The largest single item in the
    plan by a wide margin.
  - `knowledge-world.js` — 2,067 lines, three.js galaxy → react-three-fiber.
  - `case-room.js` (2,454) — live deal-room chat; depends on the case message API.
  - `case-3d.js` (1,626) and `concept-pad.js` (1,569) — 3D viewer + whiteboard.
  - `security-center.js` (1,569), `staff.js` (3,626) — fold into Phase 9.
  - `growth-studio.js` (795) — flat-lay desk scene, exact top-down camera
    (`HOME_POS 0, 9.3, 0.02`).
  - `decoration-fx.js` + `palette.js` (1,540) — WebGL shader previews
    (galaxy / aurora / ember).
  - `portfolioCustomLayout.ts` — the shared builder/published renderer. Its
    parity guarantee (one renderer, two surfaces) must survive the port, with
    the harness rebuilt.

Until Phase 10 lands, those routes return a maintenance view from the Next app
rather than a 404, so Discord links do not break.

---

## 7. Risks

| Risk | Mitigation |
| --- | --- |
| Gates silently weaken during the loader extraction | Gate verdicts are part of the typed view model; add a test per gated route asserting the signed-out verdict |
| Discord deep links break | URL parity enforced in Phase 2; a route-table test asserts every pre-migration path resolves |
| Two processes both touch VinDB | Lint rule banning `@/services` imports under `apps/web`; it is the single most important guardrail here |
| Delete-first takes the product offline | Demolish on a `nextjs` branch, keep `main` deployed, merge at the Phase 7 gate |
| Phase 2 rushed, read logic lost with the pages | Phase 2 is verifiable while the old pages still render — diff `/api/view/*` against the Phase 0 screenshots before Phase 3 deletes anything |
| Phase 10 stalls the migration | Phases 7/8/9 do not depend on it; unported rich routes serve a maintenance view so Discord links keep resolving |
| Deploy host can't run two processes | Verify in Phase 4 before any page work, since it invalidates the topology |
| Stale vault notes mislead the rebuild | The vault still describes `public-surface.css` and the light public surface, both deleted in the Nov 9 commissions pivot. Update `02 - AstralBot SaaS & Developer OS/*` after Phase 1 |

---

## 8. Decisions

**Settled**

- **Demolition order** — delete-first, on a `nextjs` branch with `main` staying
  deployed until the Phase 7 gate.
- **Design system** — Route A. Free: Radix Colors 3.0.0 + Radix/Base UI
  primitives + the SF stack, authored into our own `DESIGN.md` and
  `apps/web/design/system.css` in the Uiverse shape. **Phase 1 is done** — see
  §9.
- **Dark-only** — confirmed by the code: `dev-os.css` is the winning cascade
  layer and the Nov 9 pivot removed the light surface. The system ships Radix's
  dark scales promoted onto `:root`, no `.dark` class.
- **Slight corners** use 3px for badges and nested rows, 4px for controls,
  and 6px for panels and overlays. See `DESIGN.md` for the token names.

**Still open**

1. **Tester program** (`testing-program.vindevs.xyz`, two launchd agents on
   :3310) — rebuild in Next, or pin to the `pre-nextjs` tag.

---

## 9. Phase 1 as built

| File | What it is |
| --- | --- |
| `DESIGN.md` | The rulebook. Read before every UI change. |
| `apps/web/design/system.css` | 660 lines: Radix dark scales (generated, incl. p3), semantic roles, space/type/shape/elevation/motion, a Tailwind v4 `@theme inline` bridge, base styles. |
| `apps/web/design/preview.html` | The visual contract, and a self-measuring contrast harness. |
| `apps/web/design/select.js` | The select primitive's keyboard, pointer and form behaviour. |
| `apps/web/AGENTS.md` | Read-DESIGN.md-first rule + the no-`@/services`-import rule. |
| `docs/design-system-legacy.md` | The old token language, archived. |
| `.claude/launch.json` | `design-system-preview` on :8802. |

Three rules came out of measuring rather than taste, and the preview page
enforces all three on reload:

1. **Solid fills take dark ink.** White on Radix step 9 measures 3.15–3.91
   across the five hues and fails 4.5:1; near-black ink measures 4.82–11.57 and
   passes. Step 9 is built to clear 3:1 as a surface, not to carry small text.
2. **Control borders are their own role.** `--vd-border` (slate-7) reaches only
   1.72–2.04:1 against our surfaces, so it separates things;
   `--vd-control-border` (slate-9) reaches 3.10–3.68:1 and identifies them.
3. **One solid fill per view.** Blue and red at step 9 have near-identical
   luminance — two filled buttons are indistinguishable in grayscale, so
   destructive actions are outlined until their confirmation step.

All 24 measured contrast pairs pass. The select preview also verifies keyboard
opening and selection, Escape, typeahead, focus return and 44px touch targets.

---

## 10. Phase 0 as built

Tag **`pre-nextjs`** on `465dfed`. Artifacts in `baseline/` — see
`baseline/README.md` for the layout and how to reproduce it.

| File | What it is |
| --- | --- |
| `scripts/baseline-routes.mjs` | Dumps the resolved route table without booting the app. A faithful re-implementation of `resolveRouteEntries()` from `lazyFileRouter.ts`. |
| `scripts/baseline-capture.mjs` | Captures every page across 3 profiles × 2 widths; one browser per combo, results written per combo. |
| `scripts/baseline-report.mjs` | Turns the captures into `baseline/INVENTORY.md`. |
| `baseline/routes.json` | 482 routes: 303 API, 179 page. |
| `baseline/manifest.json` | Coverage, failures, non-200s, resolved dynamic ids, the gate matrix. |
| `baseline/extract/**` | Per-page structure — forms with their fields, control counts, headings, internal links. The part that machine-compares. |
| `baseline/shots/**`, `baseline/html/**` | ~400 MB, gitignored. Must be copied somewhere durable before Phase 3. |

### What Phase 0 corrected in this plan

1. **193 page files are 179 routable URLs** (§1). The other 14 are
   `_`-prefixed shared modules the router ignores by design.
2. **The page layer is not read-only** (§1). 26 page files export `POST`, with
   no equivalent in `src/routes/api/**`. The original check used a grep that
   could not match the real syntax. Phase 2 now has a second half (§6).

### A bug found and fixed on the way

`/network` — a public page — took **exactly 30.009s on every request**.
`countDirectory()` used `Prisma.networkMember.groupBy`, and `groupBy` is not in
VinDB's `SUPPORTED_OPERATIONS`. `FallbackDatabase.intercept()` passes an
unsupported operation straight through to the primary Prisma client, which has
had no reachable server since Mongo was retired, so the call waited out the
driver's connect timeout and threw into the caller's `.catch(() => null)`. The
page rendered fine, just thirty seconds late, and nothing logged it.
`/staff/network` ran the same query inline.

Both now use a supported `findMany` plus an in-memory tally, keeping `groupBy`'s
return shape. **30.009s → 0.007s.** This is backend, so it stands independently
of the rebuild.

The class of bug is worth remembering: any page that is slow but returns 200,
whose data is wrapped in a `.catch()`, is a candidate for running an operation
VinDB does not implement.

### Known limits of the baseline

- Captured against `data/localhost-vindb` with Discord off, so anything whose
  content comes from a live Discord fetch renders its fallback.
- Dynamic routes with no inbound link anywhere in the product could not be
  captured; they are listed in `manifest.json` under `dynamicUnresolved`.
- Pages are captured as a static document. Flows that only exist after a click
  — the deal room's live chat, the document editor's canvas, Spotlight — are in
  the baseline only in their initial state.
- `/staff/network` and `/staff/network/:applicationId` are `superuserOnly`, so
  the `staff` profile captures them as 403. Every other staff page is covered:
  no page gates on rank and only three gate on department.

---

## 11. Phase 2 as built

Two halves, as §6 describes. The **writes half is complete**; the **loaders half
is started, with the seam built and proved and 177 pages still to move.**

### What landed

| Artifact | What it is |
| --- | --- |
| `src/views/_types.ts` | The view-model contract: `ViewShell`, `ViewEnvelope`, `ViewResult` (view / redirect / error), `ViewContext`, `ViewLoader` |
| `src/views/_context.ts` | `buildViewContext(req)` — the three-line session prelude 232 pages repeated, done once |
| `src/views/_registry.ts` | Path → loader, resolved by **lazyFileRouter's own walk and priority sort** |
| `src/routes/api/view/[...path].ts` | `GET /api/view/<page path>` → the same view model as JSON |
| `src/actions/_types.ts` | The write contract: `ok` / `reject` / `invalid` / `rerender`, plus cookie `effects` |
| `src/actions/_express.ts` | `respondToPage` (today's behaviour, unchanged) and `respondToApi` (JSON) |
| `src/actions/**` (21 modules) | Every page-level write, moved out of the page files |
| `src/routes/api/**` (21 routes) | The JSON twin of each one |
| `src/utils/html.ts` | The four renderer helpers that outlive the renderer, salvaged early so Phase 3 is a pure delete |
| `src/utils/orgGuard.ts` | `evaluateOrgContext` — the org access rule, outside the page layer |
| `src/utils/staffSetupOptions.ts` | `/staff/setup`'s option lists and validation sets, shared by the form and the write |
| `scripts/parity-raw.mjs` | The raw-response parity harness (below) |
| `scripts/write-endpoint-smoke.mjs` | The Phase 3 gate: proves every write path answers on both surfaces |
| `src/views/staff/events/_ce.ts`, `src/views/organizations/_org.ts` | The preludes the CE and org families share |
| `src/utils/orgGuard.ts`, `src/services/CommunityEventsService/access.ts` | `evaluateOrgContext` / `evaluateCeAccess` — the two page guards, as verdicts |
| `src/services/CommunityEventsService/shellCounts.ts`, `src/services/OrganizationService/featureRows.ts`, `src/utils/staffSetupOptions.ts` | Reads and config tables lifted out of page files that Phase 3 deletes |
| `baseline/parity-urls/` | URL lists for surfaces the default capture cannot reach |

`npm run parity:capture`, `npm run parity:diff`, `npm run smoke:writes`,
`npm run smoke:views`, `npm run audit:views`.

*Status for the routes audited in this phase. 127 of 146 HTML pages have loaders.*

### The parity harness, and why `baseline/` was not enough

The Phase 0 captures store the **serialized DOM** (`page.content()`), which is
post-hydration and attribute-normalized — self-closing slashes gone,
client-added attributes present. Diffing a loader extraction against it produced
418 lines of noise on the first page tried, none of it real.

So `scripts/parity-raw.mjs` fetches the bytes Express actually emits, with no
browser involved: 151 URLs × 3 profiles = **453 responses**, captured from the
committed code before anything was touched (`baseline/parity/before`, gitignored
with the rest), and again after. It normalizes at compare time only — CSRF
tokens, OAuth `state`, session ids, signed media URLs, `generatedAt` stamps —
and leaves the files verbatim so a suspicious page can still be read as served.

**453/453 byte-identical** on the default set, and **34/34** on the
organization set (below). Every refactor in this phase changed nothing
observable.

Two things the harness had to learn, both found by it reporting a difference
that was not one. Per-request values are normalised at compare time — CSRF
tokens, OAuth `state`, session ids, signed media URLs, `generatedAt` stamps, and
relative times, because "162d ago" becoming "163d ago" overnight is the clock.
And a capture started before the server finished booting records `-1` for
everything and then reports 453 "status changes"; the capture step now warns and
exits non-zero instead.

**The default 151 URLs cannot reach every surface.** Each
`/organizations/:slug/*` page is gated on membership and none of the three
default profiles is a member of any org in the local database, so the whole org
surface compared as 403-vs-403 — a green run that proved nothing about it. The
harness grew a `--profiles` flag and `baseline/parity-urls/` holds the URL list:
the `creator` profile owns an org locally, so all 18 org pages are compared with
real data as a member. That gap is worth looking for on every tranche; a parity
run that cannot reach a page says nothing about it.

### Writes: 26 files, 21 actions, 5 redirects

Phase 0 reported 26 page files exporting `POST`. Of those:

- **21 carry logic** and are now in `src/actions/**`, each called by both the
  page form and a new `/api/**` route.
- **5 are redirect shims** — `/staff/{quota,punishments,promotions,profile,leave}`
  forward to the matching `/staff/workspace` tab with a 307. There is nothing to
  port; Next.js reproduces them as redirects, not routes. The smoke test checks
  all five anyway, because a 307 *is* their whole contract.

Two of the 21 were never pages at all: `/organizations/switch` and
`/organizations/respond` are POST-only JSON endpoints that had been filed in the
page tree. They now live at `/api/orgs/{switch,respond}`, with the old paths
kept because live forms still post to them.

**Faithfulness rule applied throughout: this was a move, not a redesign.** Where
a handler answered a form POST with a JSON 400 — which renders as a page of JSON
to the person who submitted it — the port keeps the JSON 400 and says so in a
comment. Three such cases are marked.

### Loaders: 127 of 146

The 179 routable URLs are not 179 loaders. Classified by what they actually
answer:

| Kind | Count | What happens to it |
| --- | ---: | --- |
| Renders HTML | **146** | Needs a loader. **127 done.** |
| Redirect only | 24 | A Next.js redirect, not a route. 8 of them are the OAuth handoffs, which stay in Express. |
| Alias | 3 | `/marketplace/{talent,community,studios}` delegate to the marketplace handler; one loader covers all three. |
| Non-HTML document | 2 | `robots.txt`, `sitemap.xml` — Express or a Next route handler, no view model. |

Done so far:

- **Community Events, all 15** (`/staff/events/**`). `requireCePage` now reduces
  to `evaluateCeAccess`, a verdict, which §4 wanted anyway; the rail's badge
  counts moved into the CE service as `loadCeShellCounts`; and
  `src/views/staff/events/_ce.ts` holds the prelude all fifteen shared.
- **Organizations, all 18** (`/organizations/**`). `loadOrgContext` reduces to
  `evaluateOrgContext` in `src/utils/orgGuard.ts`, symmetrical with
  `staffGuard.ts`; `src/views/organizations/_org.ts` holds the prelude.
- **All four pages behind the Discord marketplace gate**:
  `/marketplace/create`, `/marketplace/assets/create`,
  `/marketplace/assets/license` and `/login`.
  `src/views/marketplace/_gate.ts` returns the verdict AND records the funnel
  impression, so a second surface cannot forget to count it. The two create
  pages have four gates in a fixed order — Discord, Roblox verification, a
  publishing mute, then the marketplace terms — and the order is the product
  rule: checked differently, a muted seller would be asked to accept terms.
- **The static pages**: `/legal/terms`, `/legal/privacy`, `/legal/imprint`,
  `/redirect` and `/testing-program`. `/redirect` is two routes in one — with
  `code` and `state` it is the Roblox OAuth return, which stays in Express, and
  the loader covers only the static hub.
- `/network`, and the two `superuserOnly` staff pages, `/staff/network` and
  `/staff/network/:applicationId`.
- **Staff payouts and signature** at `/staff/cases/robux` and `/staff/signature`.
  The payout model supplies the review card's fields, including IDs and amount,
  while automation diagnostics stay in the payments service.
- **Staff logs, appeals, tickets, class hosting and security** at
  `/staff/administrative/logs`, `/staff/appeals`, `/staff/tickets`,
  `/staff/classes/host` and `/staff/security`. The legacy staff refusal page now
  lives under `src/routes/staff/`. The shared access verdict and API guard can
  run independently of the renderer.
- **Staff class scheduling, ticket detail, admissions queue, community
  improvements, Discovery, Automod, payment exceptions and Roblox automation.**
  The new view models cover the existing controls and preserve each route's
  access checks. The Automod page, API and navigation use the same department
  list. The Roblox credential view returns permissions and rotation history.

- **Organization account entry** covers the four VinAuth screens and the
  organization invite view. Portfolio terms, skills, and new deals now have
  a read contract as well. The deal invitation URL still runs its consent
  action in Express on GET, so it stays outside the read API.
- **Workspace overview, projects, developers, teams, members, settings,
  knowledge, messages, tasks, and both document views** use shared loaders.
  The chat service copies the message list before reversing it, so repeated
  reads cannot flip the order in the shared read cache.
- **Public events, giveaway index and detail, giveaway sponsorship, class
  ratings, marketplace analytics, network directory, community profiles, and
  network application forms** have loaders. Public giveaway responses carry
  display fields and draw verification data. Marketplace analytics still
  checks Premium before sending metrics.
- **Marketplace assets and protected hiring** share their public read limits
  between the page and JSON view. Asset models preserve seller redaction and
  carry download links only for a purchase with access.
- **Staff assets, admissions detail, Careers, its application form, Staff Org,
  and Staff Server** have loaders. The models keep the existing sign-in,
  department, and superuser checks and project the fields the UI uses.

The staff tranche was verified against an isolated VinDB copy with synthetic
log, payout, appeal and class records. The default 453 responses, 36 organization
responses and one superuser network response matched. The 60 focused staff
responses had three expected differences: the `Older logs` link appeared on
repeated reads after the log service stopped mutating the cached result array.
The focused HTML, corresponding JSON views, and write smoke all passed.

The next staff tranche matched all 64 focused responses with seeded records and
all 490 responses across the default, organization and superuser checks. The
JSON checks covered the existing role gates, an encoded ticket ID, class
scheduling, review filters and local payment exceptions. Stripe was disabled
during the comparison, so its unavailable state was exercised.

The auth, workspace, events, and public network tranche matched all 143 focused
Express HTML responses. The default check matched 448 of 453 byte for byte.
The five differences came from a date rollover in three sitemap responses, a
time-of-day greeting, and the corrected workspace message order. Accounting for
those exact differences brought the comparison to 453 of 453. The backend
suite passed 134 tests, and the write smoke passed all 21 scenarios on both
surfaces and all five login shims. Browser checks on the Next.js build covered
legal copy, sign-in and registration, both reset screens, directory publication,
and filtering. The network overview and directory linked through to active
Guild and Partner listings. Suspended profiles returned a 404 with `noindex`.
The application preserved field errors and answers with JavaScript enabled and
disabled, and signed-out submissions kept the selected tier in the login
return path. These checks used local fixtures and did not submit an application
for review.

The marketplace and staff tranche matched 84 seeded Express responses across
signed-out, member, staff, and superuser profiles. Direct view checks covered
asset redaction and download access, the shared marketplace read limit,
staff authorization, an open Careers role, a roster assignment, and a staff
server registration. The wiring audit passed for all 124 loaders. The staff
view smoke passed on 110 paths and skipped 14 without recorded instances.
The production Next.js build verified Skills navigation and the five
Portfolio Terms clauses at mobile width. Browser fixtures covered the Skills
loading and empty states and verified that retry re-fetched the view after a
temporary backend failure. The design reference passed all 31 contrast
measurements.

### Priority pages in the Next.js preview

- **Home** links straight to hiring, finding work, browsing portfolios, and opening the workspace. The news feed still uses the existing backend.
- **Marketplace** has searchable job listings, listing details, asset search and details, and a short guide to protected hiring. The jobs filter includes older records that stored the job's specialty as its category.
- **Portfolios** has a searchable directory and creator profiles with work samples and a way to contact or hire the creator. The builder and custom layouts are still served by Express.
- **Workspace** has a shared navigation bar for projects, tasks, documents, and messages. The task board and chat composer use the existing write endpoints. People, settings, and the knowledge map live under More workspace tools.

The full deal room, document editor, listing and asset publishing forms, multi-item cart, advanced asset actions, workspace preferences, and the 3D knowledge map still use their existing screens. Each remains reachable from the new pages. The existing marketplace listing form and portfolio builder use clearer labels while their interactions are being ported. The priority browse routes matched the existing Express responses across 48 signed-out, member, and staff checks. The current view smoke passed 113 routes and skipped 14 without a recorded instance.

Three rules came out of doing them, and they are the ones to keep:

**1. The view model is JSON.** A `Set` crosses as `{}` with nothing in it and no
error anywhere. The org chrome carries a permission set and a feature set, so
emptying either silently would turn an access control into an open door on the
new surface while the old one kept working. They travel as arrays and the
surface rebuilds a Set if its template wants one. `src/views/_types.ts` says so
at the top of the envelope type.

**2. Anything rendered from a service constant has to travel in the model**,
because `apps/web` may not import `@/services`. `/legal/terms` quotes prices and
seat limits from the catalog; `/network` renders the network rules from
`definitions.ts`; `/staff/events/new` builds its prize-kind select from
`CE_PRIZE_DEFINITIONS`. A loader that returned only query results would hand the
rebuilt page an invitation to hardcode `$20`.

**3. Copy stays on the surface, decisions move to the loader.**
`/staff/events/:id/voting` carries `phase`, not "Staff and premium round";
`/organizations` carries `lastActivityAt`, not "3d ago". But *which* status
counts as closed, *which* category a task belongs in, and whether a control may
be offered at all are read decisions and they resolve in the loader.

**Still to do: 22 loaders.**
`src/views/staff/_staff.ts` and `src/routes/staff/_denied.ts` are in place for
the staff ones, with `evaluateStaffAccess` now session-based rather than
request-based like the other two guards.

Not every staff page uses `requireStaffPage`: several roll their own department
check and render a bespoke 403. Those loaders report a `forbidden` state inside
a `view` rather than returning an `error`, so the page keeps its own refusal
page instead of being handed the generic one.

The gate instrumentation question from the first pass is settled:
`emitGateImpression` took the request only to read two growth cookies and the
attribution query, so `readFunnelRequestContext(req)` now reads them once and
`ViewContext.growth` carries them. A loader can record a gate impression
without touching `req`, which is what the four marketplace gates need.

### Verifying a loader, which parity alone does not

The parity harness exercises each loader through its PAGE. That misses two
whole classes of defect, and both were found by adding checks for them rather
than by reading code.

**`npm run smoke:views`** calls the registered loaders through `/api/view`
for the selected profile. It exercises paths with a recorded instance and
checks the answer parses, carries a known `kind`, and contains no suspicious `{}`. That last one matters: a `Set`
or a `Map` in a view model serializes to an empty object with no error
anywhere. The page never notices because it holds the real object; the Next.js
app gets an empty one and renders nothing, or, for a permission set, renders a
control nobody should see. A model in a blocked state is skipped, since its
empty collections are deliberate.

**`npm run audit:views`** reads the wiring statically and looks for the four
things that typecheck but are wrong:

| Check | What it would mean |
| --- | --- |
| dead loader | nothing imports it; the page still does its own reads and Phase 3 deletes the only caller |
| unhandled gate | the page reads `result.envelope` without handling a refusal — an access control turned cosmetic |
| double read | the page kept the query it handed to the loader; the work happens twice and the copies can disagree |
| literal shell | the page renders its own title instead of the model's, so the two surfaces disagree about the same page's `<head>` |

The last one was real and the audit is why it was found. Eight pages rendered a
literal title; on five of them the model and the page actually disagreed —
`/login` was "Login" on the Express page and "Sign in" in the model, and
`/staff/network`'s model carried neither the real title nor its description.
Nothing failed, nothing was slower, and the rebuilt page would simply have had
the wrong `<head>`. All eight now spread the shell, and the shell is where
`/organizations/plans` composes its meta description from live catalog prices.

### A canonical URL is not derived from the request

`absoluteUrl(ctx, path)` resolves against the configured base URL, so on a
local or staging host it produces a local or staging address. Most pages want
that. A few do not, and `/appeals` is the one that caught it: its canonical was
a literal production URL because the page is linked from ban notices that may
be read anywhere, and a canonical pointing at whatever host served the response
drops the real page out of the index in favour of a staging address.

The extraction swapped the literal for `absoluteUrl` and the parity harness
reported it immediately — three responses, ten bytes each. **When a page had a
literal URL, keep the literal**, and say in the loader why it is not derived.

### Three bugs found while doing it

**1. `[...rest]` routes would have crashed the router.** `convertCatchallSyntax`
emitted a bare `*`, which Express 5's path-to-regexp v8 rejects outright
("Missing parameter name"). It went unnoticed only because no `[...rest]` file
existed — the first one added would have taken route registration down at boot.
Fixed to emit `*name`. `calculateRoutePriority` and `scripts/baseline-routes.mjs`
use the same syntax. The view API matches the raw request path so the registry
decodes each parameter once and preserves the encoded URL in login redirects.

**2. Two app processes were writing to VinDB at once.** Restarting the local
server by hand spawned a second full instance while a supervised one was already
running, so two processes held the same shard files — the exact hazard §2 is
built around. Both are gone. For the record: the local server is supervised and
**respawns on its own** when the listener is killed; starting
`scripts/start-localhost.mjs` again creates a duplicate.

**3. `/legal/{terms,privacy,imprint}` show the signed-out header to signed-in
visitors.** None of the three passes `sessionUser` to `renderPage`. Found by
accident — adding it to the terms loader made the page 45 KB bigger for a member
and broke parity. Left wrong, because Phase 2 is a move; the rebuild should fix
it deliberately. It is the first entry on that list.

### What a Phase 3 check now looks like

`npm run smoke:writes` posts to all 21 write paths **and** their 21 API twins,
plus the 5 shims. Every request is deliberately refused — empty body, no CSRF
token, and a profile that is not a member of the org — so it proves the route is
registered, the guard survived the port, and the two surfaces refuse the same
way, without writing anything.

One thing it taught: `enforceAuthenticatedMutationProtection` is applied
**globally** to every authenticated mutation, and `verifySessionMutationRequest`
accepts a valid token *or* a same-origin `Origin` header. A POST with neither is
refused by middleware and never reaches the handler — so a smoke test that sends
neither proves only that the middleware works. The script sends `Origin`
deliberately, and says why.


### How revampable the design is after this

The question this layer has to answer is: once the loaders are done, can the
whole look be replaced without touching the reads? The audit at 113 loaders
found:

| Check | Result |
| --- | --- |
| Loaders containing HTML, `escapeHtml` or `renderPage` | **0** |
| Loaders importing `src/utils/render.ts` | **0** |
| Loaders importing `express` | **0** (only `_context.ts` and `_types.ts`, which bridge the request) |

So the reads survive deleting the renderer, which was the point. A revamp
rewrites templates and keeps every loader, and `/api/view/<path>` already
serves each one as JSON, so a new surface can be built against it page by page
while the old one still answers.

**The one real drag is `ViewShell`.** It was lifted straight out of
`renderPage`'s arguments, so it carries fields that only mean something to the
Express shell:

| Field | Loaders using it | Survives a revamp? |
| --- | ---: | --- |
| `title`, `description`, `seo` | 64 / 39 / 23 | yes — document metadata |
| `navActive`, `sessionUser`, `showStaffNav`, `staffAccess` | 66 / 58 / 45 / 5 | yes — chrome state |
| `bodyClassName` | 15 | no — a class name in the old stylesheet |
| `mainContainerClassName` | 5 | no — same |
| `chrome`, `pageKey`, `pageCategory` | 3 / 1 / 1 | no — shell-internal switches |
| `headExtra` | 0 | no — raw `<link>` tags; deliberately kept on the routes |

**19 of the 113 loaders** carry at least one presentational field (the column
above sums to more because several carry two). All of them are a CSS class
name or a shell switch. That is the whole debt a revamp pays: delete those six
fields from `ViewShell` and 19 loaders lose a line or two each. Nothing else in
the layer knows about the old look.

`headExtra` reaching **zero** is the rule to hold. Stylesheet links belong to
whichever surface is rendering — `/shortlist` and `/events/[slug]` both build
theirs on the route, from asset-version constants the loader never sees. A
loader that emitted a `<link>` would pin the new surface to the old
stylesheets.

**The design system is a separate question, and it is in better shape.**
`apps/web/design/system.css` holds 278 `--vd-*` declarations, and sections 2
onward contain **8** raw hex values, all of them `#000` inside a `mask-image`,
where black is an alpha stencil rather than a colour — it never paints. So a
re-skin is an edit to section 2's role mappings, not a search for hardcoded
values.

What is NOT revampable cheaply, and should be understood before promising
otherwise:

1. **The old page templates.** They are ~40k lines of string-built HTML with
   their own class vocabulary, and Phase 3 deletes them rather than porting
   them. `/help` alone carries a 13-entry map of raw hex category colours. None
   of that moves.
2. **Parity stops being the safety net.** `scripts/parity-raw.mjs` pins the old
   HTML byte for byte, which is exactly right for a move and useless for a
   revamp — the whole point of which is that the bytes change. After Phase 3
   the loaders ARE the contract, and `smoke:views` plus the per-loader checks
   are what remains.
3. **Client scripts under `public/ux/`.** They address the old markup by class
   and id. A revamp rewrites them with the templates.
