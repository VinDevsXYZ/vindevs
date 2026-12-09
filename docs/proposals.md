# Feature Proposals

Capabilities identified during the VinDevs 3.0 release pass that do not exist yet in the repository, along with their concrete benefits and recommended implementation path.

---

## 1. Direct 500 MB Video Hosting & Transcoding (Storage Pro)

**Current state:** Users can paste free external video links (YouTube, X, Vimeo, Streamable) in the Feed and Portfolio Builder. Direct native uploads up to 500 MB currently route to a Storage Pro request (`/cases/new?kind=storage`).

**Proposal:** Add a presigned direct-to-object-storage upload pipeline (Cloudflare R2 or S3) with chunked multipart uploads and server-side size enforcement (`500 MB` cap for Storage Pro subscribers, `0 MB` native video on the free tier).

**Benefits:**
- Lets developers upload raw Roblox Studio playtests and uncompressed showcases directly inside VinDevs without maintaining a third-party YouTube channel.
- Creates a clear, margin-positive Storage Pro subscription tier while keeping external video embeds free.

---

## 2. True GLTF/GLB Mesh Rendering on the Feed 3D Commenter

**Current state:** `apps/web/components/model-commenter.tsx` provides an interactive 3D orbit stage and spatial pin-commenting backed by feed replies (`[3D Pin x%,y%]`), using a lightweight procedural geometry stage when external `.glb`/`.gltf`/`.obj` files are linked.

**Proposal:** Lazy-load `three` (`GLTFLoader` + `OrbitControls` — `three` is already in root `package.json`) inside `ModelCommenter` with a CORS-safe media proxy so actual uploaded `.glb` and `.obj` meshes render with surface normals and lighting, and pins attach to 3D surface hit coordinates (`Vector3`) rather than 2D viewport percentages.

**Benefits:**
- Modelers, builders, and art directors can rotate the real asset mesh and pin feedback onto exact parts of a weapon, rig, or map.

---

## 3. Roblox Creator Dashboard OAuth Sync for Game Ops

**Current state:** Game Ops reads public Roblox experience telemetry (active players, visits, favorites, and full game pass pricing catalogs) automatically from a game link, Place ID, or Universe ID, while private retention and revenue totals use JSON report import.

**Proposal:** Integrate Roblox OAuth2 Creator scopes in Game Ops so founders can authorize read-only access to their own experience's retention, DAU, and developer-product metrics without exporting JSON files manually.

**Benefits:**
- Turns Game Ops into a live daily telemetry console for founders and gives paid Game Performance & Monetization Consultations verified historical data.

---

## 4. Remaining Legacy Express Routes Migration

**Current state:** Most high-traffic surfaces run natively in `apps/web` (`/` Feed, `/news`, `/marketplace`, `/portfolios`, `/portfolios/create`, `/profile`, `/profile/transactions`, `/profile/settings`, `/profile/applications`, `/promoted-games`, `/shortlist`, `/network`, `/skills`, `/legal/*`, and all `/workspaces/*` tools including the native 3D Knowledge Map and Studio Hub). A small set of write/admin routes still proxy to the Express server via `next.config.ts` (`/marketplace/create`, `/marketplace/assets/create`, `/cases/new`, `/network/dashboard`, `/login`, and `/staff/*`).

**Proposal:** Port `/marketplace/create`, `/marketplace/assets/create`, and `/cases/new` into `apps/web` using the same visual configurator layout introduced in `/portfolios/create`.

**Benefits:**
- Removes the remaining Express UI boundary completely and allows setting `VINDEVS_LEGACY_FALLBACK=0` in production.

---

## 5. Server-Persisted Odoo-Style App Preferences

**Current state:** Each user's installed modular apps (`Workspace`, `Marketplace`, `Portfolios`, `Network`, `Skills`) and role preset selection persist per browser in `localStorage`.

**Proposal:** Store `installedApps` and `selectedRole` in `UserProfile` (via `POST /api/profile/apps`) and return them inside `shell.sessionUser` so app tabs follow the user across desktop and mobile sessions and appear during initial onboarding right after Discord/VinAuth sign-in.

**Benefits:**
- New members choose their role once on sign-up and keep their exact Odoo-style workspace bar on every device.
