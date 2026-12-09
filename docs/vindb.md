# VinDB

VinDB is the local document storage engine used by VinDevs. It stores model collections as canonical `.vindb` JSON files with SHA-256 checksums, supports hash-based sharding for fast single-record writes, and exposes Prisma-style query methods.

## Why VinDB Exists

Self-hosted and single-node deployments should not require a separate database cluster just to boot. VinDB stores data on disk in plain, inspectable files while keeping reads in memory and writes crash-safe:

- **Tamper detection:** Every `.vindb` file sorts its JSON keys alphabetically and wraps its payload in an envelope containing a `sha256:` checksum.
- **Fast collection summaries:** Because keys are sorted alphabetically, `checksum` and `recordCount` sit at the top of each file. The engine reads only the first 16 KB (`src/utils/vindbHeader.ts`) to list collection counts without parsing a 75 MB file.
- **Incremental sharded writes:** Large collections split into `N` shard files. Editing one record rewrites one shard instead of the whole collection.
- **Atomic disk writes:** Every write goes to a temporary file and renames into place, avoiding partial files on crashes.

## File Format

- **Extension:** `.vindb`
- **MIME type:** `application/vnd.vindb+json`
- **Version:** `1`

```json
{
  "checksum": "sha256:...",
  "createdAt": "2026-04-01T00:00:00.000Z",
  "format": "vindb",
  "kind": "collection",
  "name": "UserProfile",
  "payload": {
    "collection": "UserProfile",
    "recordCount": 128,
    "records": []
  },
  "updatedAt": "2026-04-01T00:05:00.000Z",
  "version": 1
}
```

### Envelope Kinds

| Kind | What it stores |
| --- | --- |
| `collection` | Records for a single model or a single shard, with optional schema metadata. |
| `partition` | A shard manifest (`partition.vindb`) holding `shardCount`, `idField`, and per-shard checksums and counts. |
| `journal` | Pending write-replay entries used during recovery and export runs. |
| `manifest` | Current storage state, last snapshot key, journal depth, and collection inventory. |

## Directory Layout

By default, VinDB writes to `data/fallback-db/` in development and `/var/lib/astralbot/vindb/` in production. Set `VINDB_STORAGE_DIR` to override this path.

```text
<VINDB_STORAGE_DIR>/
├── live/
│   ├── Guild.vindb                 # Single-file collection
│   ├── UserProfile/                # Sharded collection
│   │   ├── partition.vindb         # Shard manifest
│   │   ├── shard-00.vindb
│   │   └── ... shard-63.vindb
│   ├── journal.vindb               # Write-replay journal
│   └── manifest.vindb              # Global state manifest
├── snapshots/                      # Point-in-time snapshot folders
├── backups/                        # Exported backup archives
└── cache/                          # Local runtime cache
```

## Sharded Storage

On a 54,888-record `UserProfile` collection (75.2 MB), rewriting one file per edit stalls disk I/O. With 64 shards enabled, VinDB hashes each record's ID field (resolved from the Prisma schema, such as `discordId` for `UserProfile` or `id` for most models), compares per-shard checksums against its cache, and rewrites only the changed shard (about 1.2 MB).

Unchanged shards perform zero disk writes. If one shard file is damaged on disk, only that shard degrades on read rather than failing the entire collection.

### Migrating Existing Collections

1. Preview the migration without modifying files:

   ```bash
   bun run vindb:shard-migrate:dry
   ```

2. Migrate collections into sharded directories (original single `.vindb` files stay on disk as backups):

   ```bash
   bun run vindb:shard-migrate
   # Target one collection or a custom shard count:
   bun run vindb:shard-migrate --collection=UserProfile --shards=64
   ```

3. Enable sharded writes in `.env` and restart:

   ```env
   VINDB_SHARDED_WRITES=true
   VINDB_SHARD_COUNT=64
   ```

See [`docs/vindb-sharding.md`](vindb-sharding.md) for benchmark numbers and rollback steps.

## Programmatic Usage (`@vindevs/vindb`)

The standalone package in [`packages/vindb`](../packages/vindb/README.md) exports format helpers, sharding utilities, and an HTTP client.

### Encoding and Verifying Files

```ts
import {
  createVindbCollectionFile,
  encodeVindbFile,
  parseVindbFile,
} from "@vindevs/vindb";

const envelope = createVindbCollectionFile("Project", [
  { id: "proj_1", title: "Obby Engine", status: "active" },
]);

const serialized = encodeVindbFile(envelope);
const parsed = parseVindbFile(serialized);
// parseVindbFile validates format, version, and SHA-256 checksum.
```

### Supported Operations

- **Reads:** `findUnique`, `findUniqueOrThrow`, `findFirst`, `findFirstOrThrow`, `findMany`, `count`, `aggregate`
- **Writes:** `create`, `createMany`, `update`, `updateMany`, `upsert`, `delete`, `deleteMany`

### HTTP Client

For authenticated admin automation against a running instance:

```ts
import { createVindbHttpClient } from "@vindevs/vindb/client";

const db = createVindbHttpClient({
  baseUrl: "http://127.0.0.1:3000",
  headers: {
    Cookie: "vindevs_session=...",
  },
});

const status = await db.status();
const profiles = await db.collection("UserProfile").findMany({
  take: 10,
});
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `VINDB_STORAGE_DIR` | `./data/fallback-db` (dev) or `/var/lib/astralbot/vindb` (prod) | Root directory for `live/`, `snapshots/`, and `backups/` |
| `VINDB_CACHE_DIR` | `<VINDB_STORAGE_DIR>/cache` | Runtime cache directory |
| `VINDB_BACKUP_DIR` | `<VINDB_STORAGE_DIR>/backups` | Local backup export directory |
| `VINDB_SHARDED_WRITES` | `false` | Set to `true` to write collections as sharded directories |
| `VINDB_SHARD_COUNT` | `64` | Number of shard files per sharded collection |
| `VINDB_LAZY_LOAD_MODE` | `0` | Set to `1` to load collections on first read instead of at boot |
| `VINDB_FORCE_LOCAL_ONLY` | `0` | Set to `1` to run purely on local VinDB storage |

## Running Tests

```bash
node scripts/run-bun.mjs test packages/vindb/src/ tests/vindbHeader.test.ts tests/vindbShardStore.test.ts
```
