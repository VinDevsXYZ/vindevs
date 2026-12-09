# VinDB Sharded Storage, Engine Core (Phase A: write speed)

Goal: a single-record write must not rewrite the entire collection file. With
MongoDB retired, VinDB is the production database, so `persistModels` rewriting
the full 75 MB `UserProfile.vindb` on every profile change was the live write
cost. Sharding fixes that.

## What it does

A collection is stored as **N shard files** in its own directory, keyed by a
stable hash of each record's id field:

```
data/fallback-db/live/
  UserProfile/                 # sharded collection (directory)
    partition.vindb            # manifest: shardCount, idField, per-shard checksum + count
    shard-00.vindb … shard-63.vindb
  Guild.vindb                  # un-migrated collection (single file), still works
```

On write, the engine partitions the in-memory rows into shards, computes each
shard's checksum, and **only rewrites shards whose checksum changed** (an
in-memory checksum cache carries across writes; it's seeded from the manifest on
boot). Every shard reuses the standard VinDB collection envelope, so it keeps the
existing checksum/tamper validation.

### Proven on real production data (54,888-record `UserProfile`, 75.2 MB)

| Operation | Before (single file) | After (64 shards) |
| --- | --- | --- |
| Edit one record | rewrite **75.2 MB** | rewrite **1 shard ≈ 1.2 MB** (~63× less) |
| Add / delete one record | rewrite 75.2 MB | rewrite 1 shard |
| No-op persist | rewrite 75.2 MB | rewrite **0 shards** |
| Round-trip integrity |, | 54,888 records preserved exactly |

`idField` is resolved from the Prisma model (`UserProfile` → `discordId`, most
others → `id`), so the migration and the engine shard records identically.

## How to enable (one-way migration)

1. **Dry run** to see what will be migrated:
   ```
   bun run vindb:shard-migrate:dry
   ```
2. **Migrate** existing single-file collections into shards (non-destructive,
   the original `<Model>.vindb` is left in place as a backup):
   ```
   bun run vindb:shard-migrate            # all collections
   bun run vindb:shard-migrate --collection=UserProfile
   bun run vindb:shard-migrate --shards=128
   ```
3. **Enable** in the environment and restart:
   ```
   VINDB_SHARDED_WRITES=true
   VINDB_SHARD_COUNT=64          # must match what you migrated with
   ```

Migration is also **lazy**: with the flag on, any collection that hasn't been
migrated yet is sharded on its first write. Reads transparently fall back to the
single file until then. The admin DB viewer (`/special-access/vindb`) is
shard-aware and lists/reads both layouts.

## Rollback

The original single-file collections remain on disk after migration. To revert,
set `VINDB_SHARDED_WRITES=false` and restart, the engine reads the single files
again. Note: writes made while sharding was enabled live only in the shard
files, so re-migrate (or copy the latest data back) before reverting if writes
happened in between.

## Safety properties

- **Flag default OFF**, no behavior change until you opt in. All existing tests
  green, types clean.
- **Atomic per-shard writes** (temp file + rename), same crash-safety as before.
- **Corruption is contained**: a damaged shard drops only its own rows on read
  rather than failing the whole collection (an integrity scan in Phase D will
  surface and repair these).
- Tests: `tests/vindbShardStore.test.ts` (one-record-edit ⇒ one-shard-write,
  round-trip, migration, no-op, corrupt-shard degradation) and
  `packages/vindb/src/shard.ts` primitives.

## Known follow-ups (next within Phase A / later phases)

- **CPU is still O(collection) per persist**: we re-serialize all shards to
  compute checksums even though only one is written. The disk write, the
  dominant stall, is already O(one shard). Dirty-shard tracking in the engine's
  mutation methods (`finalizeMutation`) will make serialization O(one shard) too.
- ~~**Go accelerator** shard-awareness~~, resolved 2026-07-03: the Go sidecar
  was removed entirely. All reads are served in-process from VinDB's in-memory
  state (no HTTP hop, no shard-format coupling).
- **Snapshots/backups** still write single-file format from in-memory rows
  (unaffected, but they don't yet benefit from incremental shard writes).
- **Encryption at rest** (also part of "engine core") is the next slice: wrap the
  shard codec in AES-256-GCM. Designed to drop in at the `encodeShardFile` /
  `decodeShardFile` boundary.
