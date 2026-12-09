# VinDevs Community

VinDevs is a developer workspace for teams building games: projects, tasks,
documents, messages, portfolios, marketplace tools, and Game Ops.

This is the public **source-available, noncommercial Community edition**.
Read and experiment with the code under [PolyForm Noncommercial 1.0.0](LICENSE.md).
Commercial use requires separate permission from VinDevs XYZ LLC. Third-party
components retain their own licenses. VinDevs branding is reserved.

The full private VinDevs deployment includes managed security, anti-abuse,
account-correlation, recovery, growth and commercial extensions. Those
implementations, credentials, user data and internal tooling are excluded here.
Community contains independently implemented baseline HTTP protections,
authentication, authorization and CSRF checks. Unavailable managed operations
are omitted or fail explicitly; no private monitoring or growth telemetry is
collected by Community's extension hooks.

## Local setup

Requirements: Bun 1.3+, Node.js 22+, and separate processes for the backend and web app.

```sh
bun install --frozen-lockfile
bun run prisma:generate
cp .env.example .env
```

Set a random `WEB_SESSION_SECRET` and configure your own Discord/OAuth IDs if you
need those integrations. Never use VinDevs production accounts or credentials.

```sh
bun run start:local
```

In another terminal:

```sh
cd apps/web
bun install --frozen-lockfile
bun run dev
```

The frontend reads and writes through HTTP; it must never import the in-process
VinDB services. The default backend origin is `http://127.0.0.1:3100`.
Set `VINDEVS_BACKEND_ORIGIN` before the web build to use a different backend.

`start:local` is for local development only and enables synthetic local sessions.
Production startup rejects local auth bypasses, disabled security middleware,
and an absent session key. Configure `TRUST_PROXY_HOPS` only for your known
reverse-proxy topology. Keep VinDB on persistent storage and run only one writer
for each storage directory.

## Checks

```sh
bun run typecheck
bun run lint:ci
bun test
cd apps/web && bun run build
```

## Layout

- `apps/web`: Next.js frontend
- `packages/view-contracts`: HTTP view contracts
- `packages/vindb`: local storage engine package
- `src`: Community backend and Discord framework
- `src/community`: baseline privacy and explicit managed-feature boundaries
- `docs`: technical documentation

## Security review

Use a local instance with synthetic data. This repository does not authorize
access to, testing of, or exploitation of live VinDevs services. Read
[SECURITY.md](SECURITY.md) before reporting a vulnerability. Public source access
does not imply that the current hosted service has passed a production security
audit.
