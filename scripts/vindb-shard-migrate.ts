import "dotenv/config";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Prisma as PrismaNamespace } from "../generated/prisma/index.js";
import {
    parseVindbFile,
    type VindbCollectionPayload,
} from "../packages/vindb/src/index.ts";
import { resolveShardCount } from "../packages/vindb/src/shard.ts";
import { migrateRecordsToShardedCollection } from "../src/utils/vindbShardStore.ts";

// Resolve the live dir without importing Configuration (which requires the full
// runtime env). Mirrors DEFAULT_VINDB_ROOT_DIR + VINDB_STORAGE_DIR override.
const resolveLiveDir = () => {
    const defaultRoot =
        process.env.NODE_ENV === "production"
            ? "/var/lib/astralbot/vindb"
            : path.join(process.cwd(), "data", "fallback-db");
    const root = process.env.VINDB_STORAGE_DIR?.trim() || defaultRoot;
    return path.join(root, "live");
};

// Offline, non-destructive migration of single-file VinDB collections into the
// sharded layout (`live/<Model>/shard-*.vindb` + `partition.vindb`). The
// original `live/<Model>.vindb` is left in place as a backup. Enable the engine
// with VINDB_SHARDED_WRITES=true AFTER running this (or rely on lazy migrate on
// first write). See docs/vindb-sharding.md.

const args = new Set(process.argv.slice(2));
const flagValue = (prefix: string) => {
    const match = Array.from(args).find((arg) => arg.startsWith(`${prefix}=`));
    return match ? match.slice(prefix.length + 1) : null;
};

const dryRun = args.has("--dry-run");
const onlyCollection = flagValue("--collection");
const liveDir = flagValue("--dir") ?? resolveLiveDir();
const shardCount = resolveShardCount(
    flagValue("--shards") ?? process.env.VINDB_SHARD_COUNT
);

const idFieldByModel = new Map<string, string>();
for (const model of PrismaNamespace.dmmf.datamodel.models as Array<{
    name: string;
    fields: Array<{ name: string; isId: boolean }>;
}>) {
    const idField = model.fields.find((field) => field.isId)?.name ?? "id";
    idFieldByModel.set(model.name, idField);
}

const RESERVED = new Set(["manifest.vindb", "journal.vindb"]);

const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const dirSize = async (dir: string) => {
    let total = 0;
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        if (entry.isFile()) {
            total += (await fs.stat(path.join(dir, entry.name))).size;
        }
    }
    return total;
};

const main = async () => {
    console.log(`VinDB shard migration`);
    console.log(`  live dir   : ${liveDir}`);
    console.log(`  shard count: ${shardCount}`);
    console.log(`  mode       : ${dryRun ? "DRY RUN (no writes)" : "APPLY"}`);
    console.log("");

    let entries: string[];
    try {
        entries = (await fs.readdir(liveDir, { withFileTypes: true }))
            .filter((entry) => entry.isFile() && entry.name.endsWith(".vindb"))
            .map((entry) => entry.name)
            .filter((name) => !RESERVED.has(name));
    } catch (error) {
        console.error(`Cannot read live dir: ${String(error)}`);
        process.exit(1);
    }

    let migrated = 0;
    for (const fileName of entries) {
        const collection = fileName.slice(0, -".vindb".length);
        if (onlyCollection && collection !== onlyCollection) continue;

        const idField = idFieldByModel.get(collection) ?? "id";
        const filePath = path.join(liveDir, fileName);
        const beforeBytes = (await fs.stat(filePath)).size;

        let records: Record<string, unknown>[];
        try {
            const parsed = parseVindbFile<VindbCollectionPayload<Record<string, unknown>>>(
                await fs.readFile(filePath)
            );
            records = Array.isArray(parsed.payload.records)
                ? parsed.payload.records
                : [];
        } catch (error) {
            console.log(`  ✗ ${collection}: skipped (parse failed: ${String(error)})`);
            continue;
        }

        const shardDir = path.join(liveDir, collection);
        if (dryRun) {
            console.log(
                `  • ${collection}: ${records.length} records, ${formatBytes(beforeBytes)} ` +
                    `→ would shard into ${shardDir} (idField=${idField})`
            );
            migrated += 1;
            continue;
        }

        const result = await migrateRecordsToShardedCollection(shardDir, {
            collection,
            idField,
            shardCount,
            records,
        });
        const afterBytes = await dirSize(shardDir);
        const usedShards = result.manifest.shards.filter((s) => s.recordCount > 0).length;
        console.log(
            `  ✓ ${collection}: ${records.length} records → ${usedShards}/${shardCount} shards ` +
                `(${formatBytes(beforeBytes)} → ${formatBytes(afterBytes)}, idField=${idField})`
        );
        migrated += 1;
    }

    console.log("");
    console.log(
        `${dryRun ? "Would migrate" : "Migrated"} ${migrated} collection(s).` +
            (dryRun ? " Re-run without --dry-run to apply." : "")
    );
    if (!dryRun && migrated > 0) {
        console.log(
            "Original single-file collections were left in place as backups."
        );
        console.log("Set VINDB_SHARDED_WRITES=true to serve from the sharded store.");
    }
};

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
