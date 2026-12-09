# `@vindevs/web`

The Next.js 15 App Router frontend for VinDevs.

## Stack

- **Framework:** Next.js 15 (App Router) and React 19
- **Styling:** Tailwind CSS v4 with Radix-based dark tokens in `design/system.css`
- **Data contracts:** Typed view payloads shared via `packages/view-contracts` (`@contracts/*`)

## Routes

| Route | Surface |
| --- | --- |
| `/` | Developer feed, updates, and quick entry into Game Ops |
| `/workspaces` | Workspace overview, deals, tasks, documents, messages, and knowledge map |
| `/workspaces/game-ops` | Roblox LiveOps readings, monetization comparison, and SecOps review queue |
| `/workspaces/game-projects` | Linked Roblox game projects |
| `/marketplace` | Community, freelance, studios, hiring, and asset listings |
| `/portfolios` | Creator portfolio directory and detail pages |
| `/news` | Platform updates and release notes |
| `/network` | Guild network directory and server applications |
| `/skills` | Developer skill tracks |
| `/legal/*` | Terms of Service, Privacy Policy, and Company details |

## Design Rules

All surfaces follow [`DESIGN.md`](../../DESIGN.md):

- Tokens live in `design/system.css` and are imported once in `app/globals.css`.
- `design/preview.html` renders the live component sheet and runs automated WCAG contrast checks.
- Do not hardcode raw hex or RGB colors, native `<select>` popups, or browser `alert`/`confirm` dialogs.
- Press `Cmd+K` (macOS) or `Ctrl+K` (Windows/Linux) on any page to open the quick navigation palette.

## Running Locally

1. Start the backend server from the repository root (`bun run start:local`).
2. Start the Next.js dev server from `apps/web`:

```bash
bun install
bun run dev
```

### Scripts

- `bun run dev`: Start the Next.js dev server on `127.0.0.1`
- `bun run build`: Build the production bundle into `dist/`
- `bun run start`: Serve the production build
- `bun run typecheck`: Run `tsc --noEmit`

### Environment Variables

- `VINDEVS_BACKEND_ORIGIN`: Backend URL used for `/api/*` and view loader requests
- `VINDEVS_LEGACY_FALLBACK=1`: Forwards unmigrated routes to the Express backend during transition
