# `@vindevs/vindb`

`@vindevs/vindb` defines the `.vindb` file format, sharding helpers, and HTTP client used by VinDevs for local storage, snapshots, and recovery exports.

Read [`docs/vindb.md`](../../docs/vindb.md) for the full storage layout, sharding migration steps, and configuration reference.

## Format

Every `.vindb` file stores canonically sorted JSON inside a SHA-256 checksummed envelope:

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

## Envelope Kinds

- `collection`: Model records stored as a single file or as an individual shard
- `partition`: Shard manifest (`partition.vindb`) recording shard count, ID field, and per-shard checksums
- `journal`: Pending write-replay entries for recovery and export workflows
- `manifest`: Current VinDB state metadata

## MIME Type

Serve `.vindb` files with `application/vnd.vindb+json`.

## Client

`@vindevs/vindb/client` provides an HTTP client for authenticated admin queries:

```ts
import { createVindbHttpClient } from "@vindevs/vindb/client";

const db = createVindbHttpClient({
  baseUrl: "http://127.0.0.1:3000",
  headers: {
    Cookie: "vindevs_session=...",
  },
});

await db.collection("UserProfile").findMany({
  take: 10,
});
```
