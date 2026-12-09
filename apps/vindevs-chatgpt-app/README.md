# VinDevs MCP Command Center

Production-backed ChatGPT Apps SDK / MCP server for VinDevs as a protected Roblox development command center.

Primary archetype: `interactive-decoupled`.

The MCP server runs as an authenticated VinDevs user, reads/writes the existing MongoDB via the generated Prisma client, persists OAuth grants/audit logs in Mongo collections, and renders dedicated ChatGPT widgets for discovery, scoping, cases, contracts, payments, delivery, notifications, draft review, and the command center.

## Production Auth Flow

ChatGPT connects through OAuth.

- Protected resource metadata: `/.well-known/oauth-protected-resource`
- Authorization server metadata: `/.well-known/oauth-authorization-server`
- Dynamic client registration: `/oauth/register`
- Login and authorization approval: `/oauth/authorize`
- Token exchange and refresh: `/oauth/token`

`/oauth/authorize` requires an existing signed VinDevs `vindevs_session` cookie. If the user is not logged in, it shows a login page that links to the real VinDevs login route. No demo users or dev bearer tokens are accepted.

Access tokens and refresh tokens are hashed before being stored in Mongo:

- `AIConnectedApp`
- `AIOAuthCode`
- `AIIntegrationToken`
- `AIIntegrationRefreshToken`

## Security Model

- Every tool/resource call resolves the connected user from the OAuth bearer token.
- Every tool declares per-tool OAuth `securitySchemes`.
- Auth failures return `_meta["mcp/www_authenticate"]` so ChatGPT opens the linking/login UI.
- Calls are rate limited per user/session/tool.
- Read tools require `ai:read`.
- Write tools require `ai:write`.
- Admin Robux tools require `ai:admin` and a VinDevs admin/superuser session.
- Write tools persist audit entries to `AIMcpAuditLog`.
- Sensitive actions require exact typed confirmations.
- Case reads/writes check real `MiddlemanCase` participation or admin access.
- Contract, delivery, offer, Robux, payment request, invitation, notification, OAuth
  client/code/token, and audit data live in first-class Prisma models (see the
  "ChatGPT MCP platform" section of `prisma/schema.prisma`). Never use
  `$runCommandRaw` here: it is a no-op in `VINDB_FORCE_LOCAL_ONLY` production
  mode, so raw writes silently vanish. Model delegates are intercepted by VinDB
  and persist correctly.

## Tool Surface

Data tools carry their widget template directly (`openai/outputTemplate`), so one
tool call fetches the data AND renders the matching VinDevs widget. There are no
separate render tools; `open_command_center` is the only display-only entry point
(the home view).

- Marketplace discovery: `search_developers`, `search_listings`, `get_listing_details` (Developer/Marketplace Discovery widget)
- Scoping: `generate_project_scope`, `estimate_project_budget`, `suggest_milestones` (Scope Builder widget)
- Offers/cases: `create_offer_draft` (Draft Review widget), `send_offer`, `create_case_from_offer`, `get_my_cases` (Case Queue widget), `get_case_details` (Case Workspace widget), `add_user_to_case`
- Contracts: `draft_contract`, `get_contract` (Contract Review widget), `update_contract_draft`, `sign_contract`
- Workspace: `send_case_message`, `create_progress_update`
- Delivery: `submit_delivery` (Delivery Review widget), `request_revision`, `approve_delivery`
- Payments: `get_payment_status`, `request_payment` (Payment Ledger widget), `request_robux_grant`
- Admin: `list_pending_robux_requests`, `approve_robux_request`, `reject_robux_request`
- Notifications: `get_notifications` (Notifications widget), `mark_notification_read`
- Standard discovery: `search`, `fetch`
- Home: `open_command_center` (Command Center widget)

### Widget design

The widget (`public/vindevs-widget-v1.html`) uses the shared VinDevs design
language from `public/ux/shell`: Manrope/Sora/JetBrains Mono, ink canvas, mint
(`#5fe3c5`) as the protected/standard accent, gold (`#e2b67a`) for money and
Robux surfaces, and semantic go/warn/stop/gold tones. It follows the ChatGPT
theme (dark and light) and previews at `/preview?view=<kind>` with sample data
(`command`, `developers`, `listings`, `scope`, `cases`, `case`, `contract`,
`payment`, `delivery`, `notifications`, `draft`).

## Resources And Prompts

Resources:

- `vindevs://user/me`
- `vindevs://marketplace/listings`
- `vindevs://marketplace/listings/{listingId}`
- `vindevs://developers/{developerId}`
- `vindevs://cases`
- `vindevs://cases/{caseId}`
- `vindevs://cases/{caseId}/contract`
- `vindevs://cases/{caseId}/timeline`
- `vindevs://cases/{caseId}/payments`
- `vindevs://notifications`

Prompts:

- Find Roblox Developer
- Create Project Scope
- Draft Protected Contract
- Summarize My Cases
- Prepare Delivery Review

## Production: embedded in the main app

In production the MCP server does not run standalone. `src/utils/vindevsMcpBridge.ts`
mounts it on the main VinDevs Express app (wired in `src/index.ts` before the
readiness gate), which makes these live on the main domain with zero proxy work:

- `https://www.vindevs.xyz/mcp`
- `/oauth/register`, `/oauth/authorize`, `/oauth/token`
- `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration`

Embedding matters for two reasons:

1. **VinDB.** Production runs `VINDB_FORCE_LOCAL_ONLY=1` with Mongo retired; the
   bridge injects the VinDB-wrapped Prisma client (`configureVinDevsMcp`), so
   model queries and `$runCommandRaw` hit live data. A standalone process with
   a raw PrismaClient would talk to a dead Mongo.
2. **Cookies.** `/oauth/authorize` reads the `vindevs_session` cookie; on the
   main domain it is always present, so ChatGPT's consent flow is seamless.

Opt out with `VINDEVS_MCP_EMBEDDED_DISABLED=1`. Set
`VINDEVS_MCP_PUBLIC_ORIGIN=https://www.vindevs.xyz` in production for
deterministic OAuth metadata (otherwise it derives from the Host header).

Standalone mode (`npm start`) still works for local design/dev work and needs a
real `MONGODB_URI`.

## Required Environment

This app expects the same production configuration as the main VinDevs app:

```bash
MONGODB_URI=...
WEB_SESSION_SECRET=...
WEB_BASE_URL=https://your-vindevs-domain.example
VINDEVS_MCP_PUBLIC_ORIGIN=https://mcp.your-vindevs-domain.example
VINDEVS_APP_DOMAIN=https://mcp.your-vindevs-domain.example
VINDEVS_PUBLIC_BASE_URL=https://your-vindevs-domain.example
VINDEVS_SUPERUSER_IDS=comma,separated,discord,ids
PORT=8787
```

`PORT` is inherited from the environment and defaults to `8787`.

## Local Run

```bash
cd apps/vindevs-chatgpt-app
npm install
npm run check
npm start
```

MCP endpoint:

```text
http://localhost:${PORT:-8787}/mcp
```

Widget preview:

```text
http://localhost:${PORT:-8787}/preview
```

## Connect In ChatGPT Developer Mode

1. Start the MCP server with production env vars.
2. Expose it with HTTPS, for example `ngrok http $PORT`.
3. Set `VINDEVS_MCP_PUBLIC_ORIGIN=https://<subdomain>.ngrok.app`.
4. In ChatGPT, enable Developer Mode under **Settings -> Apps & Connectors -> Advanced settings**.
5. Create a new app and paste `https://<subdomain>.ngrok.app/mcp`.
6. ChatGPT discovers OAuth metadata and opens the VinDevs login/authorization flow.
7. Refresh the app after tool, widget, or metadata changes.

## Validation

Run:

```bash
npm run check
npm audit --omit=dev
```

The unauthenticated smoke test should return `_meta["mcp/www_authenticate"]`:

```bash
curl -sS \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_my_cases","arguments":{}}}' \
  "http://localhost:${PORT:-8787}/mcp"
```
