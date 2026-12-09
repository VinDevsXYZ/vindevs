import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
    readShardedCollection,
    writeShardedCollection,
    writeShardedCollectionPartial,
    migrateRecordsToShardedCollection,
    SHARD_MANIFEST_FILE,
} from "../src/utils/vindbShardStore.ts";
import {
    assignShard,
    partitionRecords,
    DEFAULT_SHARD_COUNT,
} from "../packages/vindb/src/shard.ts";

const makeRecords = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
        id: `user_${index}`,
        name: `User ${index}`,
        balance: index * 10,
    }));

const sortById = <T extends { id: string }>(rows: T[]) =>
    [...rows].sort((a, b) => a.id.localeCompare(b.id));

describe("vindbShardStore", () => {
    let dir: string;

    beforeEach(async () => {
        dir = await fs.mkdtemp(path.join(os.tmpdir(), "vindb-shard-"));
    });
    afterEach(async () => {
        await fs.rm(dir, { recursive: true, force: true });
    });

    test("round-trips all records through shards", async () => {
        const records = makeRecords(500);
        await writeShardedCollection(dir, {
            collection: "UserProfile",
            idField: "id",
            records,
        });

        const result = await readShardedCollection(dir);
        expect(result).not.toBeNull();
        expect(result!.records).toHaveLength(500);
        expect(sortById(result!.records as { id: string }[])).toEqual(
            sortById(records)
        );
        expect(result!.manifest.shardCount).toBe(DEFAULT_SHARD_COUNT);
        expect(result!.manifest.recordCount).toBe(500);
    });

    test("distributes records across many shards (not all in shard 0)", () => {
        const records = makeRecords(500);
        const buckets = partitionRecords(records, "id", DEFAULT_SHARD_COUNT);
        const nonEmpty = [...buckets.values()].filter((b) => b.length > 0).length;
        expect(nonEmpty).toBeGreaterThan(DEFAULT_SHARD_COUNT / 2);
    });

    test("editing ONE record rewrites exactly one shard", async () => {
        const records = makeRecords(500);
        const first = await writeShardedCollection(dir, {
            collection: "UserProfile",
            idField: "id",
            records,
        });
        // First write is a full write: every shard created.
        expect(first.writtenShards.length).toBe(DEFAULT_SHARD_COUNT);

        // Mutate a single record and persist again with the prior checksums.
        const edited = records.map((r) =>
            r.id === "user_123" ? { ...r, balance: 999999 } : r
        );
        const second = await writeShardedCollection(dir, {
            collection: "UserProfile",
            idField: "id",
            records: edited,
            previousChecksums: first.checksums,
        });

        expect(second.writtenShards).toEqual([
            assignShard("user_123", DEFAULT_SHARD_COUNT),
        ]);
        expect(second.writtenShards.length).toBe(1);

        const result = await readShardedCollection(dir);
        const reread = (result!.records as { id: string; balance: number }[]).find(
            (r) => r.id === "user_123"
        );
        expect(reread!.balance).toBe(999999);
    });

    test("adding and deleting a record each rewrite one shard", async () => {
        const records = makeRecords(300);
        const first = await writeShardedCollection(dir, {
            collection: "UserProfile",
            idField: "id",
            records,
        });

        const withNew = [...records, { id: "user_NEW", name: "New", balance: 1 }];
        const added = await writeShardedCollection(dir, {
            collection: "UserProfile",
            idField: "id",
            records: withNew,
            previousChecksums: first.checksums,
        });
        expect(added.writtenShards).toEqual([
            assignShard("user_NEW", DEFAULT_SHARD_COUNT),
        ]);

        const removed = withNew.filter((r) => r.id !== "user_42");
        const afterDelete = await writeShardedCollection(dir, {
            collection: "UserProfile",
            idField: "id",
            records: removed,
            previousChecksums: added.checksums,
        });
        expect(afterDelete.writtenShards).toEqual([
            assignShard("user_42", DEFAULT_SHARD_COUNT),
        ]);

        const result = await readShardedCollection(dir);
        expect(result!.records).toHaveLength(300); // +1 added, -1 deleted
        expect(
            (result!.records as { id: string }[]).some((r) => r.id === "user_42")
        ).toBe(false);
    });

    test("partial write touches only dirty shards and keeps clean descriptors", async () => {
        const records = makeRecords(400);
        const first = await writeShardedCollection(dir, {
            collection: "UserProfile",
            idField: "id",
            records,
        });

        // Simulate the engine's dirty-shard flush: one record changed, so
        // only its shard is re-encoded and rewritten.
        const targetShard = assignShard("user_77", DEFAULT_SHARD_COUNT);
        const edited = records.map((r) =>
            r.id === "user_77" ? { ...r, balance: 424242 } : r
        );
        const bucket = edited.filter(
            (r) => assignShard(r.id, DEFAULT_SHARD_COUNT) === targetShard
        );

        const partial = await writeShardedCollectionPartial(dir, {
            collection: "UserProfile",
            idField: "id",
            previousManifest: first.manifest,
            dirtyBuckets: new Map([[targetShard, bucket]]),
            previousChecksums: first.checksums,
        });

        expect(partial.writtenShards).toEqual([targetShard]);
        expect(partial.manifest.shardCount).toBe(DEFAULT_SHARD_COUNT);
        expect(partial.manifest.recordCount).toBe(400);
        // Clean shards keep their previous checksums verbatim.
        for (const shard of partial.manifest.shards) {
            if (shard.index !== targetShard) {
                expect(shard.checksum).toBe(
                    first.checksums.get(shard.index)!
                );
            }
        }

        const result = await readShardedCollection(dir);
        expect(result!.records).toHaveLength(400);
        const reread = (
            result!.records as { id: string; balance: number }[]
        ).find((r) => r.id === "user_77");
        expect(reread!.balance).toBe(424242);
    });

    test("partial write with an unchanged bucket skips the disk write", async () => {
        const records = makeRecords(150);
        const first = await writeShardedCollection(dir, {
            collection: "UserProfile",
            idField: "id",
            records,
        });

        const targetShard = assignShard("user_9", DEFAULT_SHARD_COUNT);
        const bucket = records.filter(
            (r) => assignShard(r.id, DEFAULT_SHARD_COUNT) === targetShard
        );
        const partial = await writeShardedCollectionPartial(dir, {
            collection: "UserProfile",
            idField: "id",
            previousManifest: first.manifest,
            dirtyBuckets: new Map([[targetShard, bucket]]),
            previousChecksums: first.checksums,
        });
        expect(partial.writtenShards).toEqual([]);
    });

    test("no-op write (identical records) rewrites zero shards", async () => {
        const records = makeRecords(120);
        const first = await writeShardedCollection(dir, {
            collection: "UserProfile",
            idField: "id",
            records,
        });
        const again = await writeShardedCollection(dir, {
            collection: "UserProfile",
            idField: "id",
            records,
            previousChecksums: first.checksums,
        });
        expect(again.writtenShards).toEqual([]);
    });

    test("migration produces a manifest and reads back identically", async () => {
        const records = makeRecords(250);
        await migrateRecordsToShardedCollection(dir, {
            collection: "Guild",
            idField: "id",
            records,
        });
        await fs.access(path.join(dir, SHARD_MANIFEST_FILE)); // manifest exists
        const result = await readShardedCollection(dir);
        expect(sortById(result!.records as { id: string }[])).toEqual(
            sortById(records)
        );
    });

    test("returns null for a non-sharded directory (legacy fallback)", async () => {
        expect(await readShardedCollection(dir)).toBeNull();
    });

    test("a corrupt shard file degrades gracefully, not catastrophically", async () => {
        const records = makeRecords(200);
        const first = await writeShardedCollection(dir, {
            collection: "UserProfile",
            idField: "id",
            records,
        });
        // Corrupt one shard file on disk.
        const target = first.manifest.shards.find((s) => s.recordCount > 0)!;
        await fs.writeFile(path.join(dir, target.fileName), "{ not valid json", "utf8");

        const result = await readShardedCollection(dir);
        // The collection still loads; only the corrupt shard's rows are absent.
        expect(result).not.toBeNull();
        expect(result!.records.length).toBe(200 - target.recordCount);
    });
});
