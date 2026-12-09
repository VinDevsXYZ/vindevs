# `@contracts/*` (`packages/view-contracts`)

Shared TypeScript view contracts connecting backend loaders in `src/views/` to pages in `apps/web/`.

## How It Works

1. Backend loaders in `src/views/` query services and return JSON matching a type in this directory.
2. `apps/web/lib/view-api.ts` fetches that JSON through `getView<T>(path)` inside React Server Components.
3. Both the backend and `apps/web` typecheck against these contracts, catching field mismatches before runtime.

## Verification

Run from the repository root:

```bash
bun run audit:views
bun run typecheck
```
