import { promises as fs } from "node:fs";
import path from "node:path";
import { Prisma as PrismaNamespace } from "@/../generated/prisma";
import { VindbDatabase } from "@/utils/prisma";
import { buildVindbCollectionSchema } from "@/utils/vindbSchema";
import {
    extractVindbHeaderNumber,
    extractVindbHeaderString,
    readFileHeaderText,
} from "@/utils/vindbHeader";
import {
    readShardManifest,
    readShardedCollection,
    SHARD_MANIFEST_FILE,
} from "@/utils/vindbShardStore";
import {
    resolveVindbLiveDir,
    resolveVindbRootDir,
    resolveVindbSnapshotDir,
} from "@/utils/vindbPaths";
import {
    createVindbCollectionFile,
    decodeVindbText,
    encodeVindbFile,
    VINDB_EXTENSION,
    VINDB_MIME,
    getVindbFileName,
    isVindbFileName,
    parseVindbFile,
    stripVindbExtension,
    type VindbCollectionPayload,
    type VindbCollectionSchema,
    type VindbJournalPayload,
    type VindbManifestPayload,
} from "../../../packages/vindb/src/index.ts";
import type { VindbOperation } from "@/utils/fallbackDatabase";

const LEGACY_JSON_EXTENSION = ".json";
const MANIFEST_BASENAME = "manifest";
const JOURNAL_BASENAME = "journal";

export const VINDB_ROOT_DIR = resolveVindbRootDir();
export const VINDB_LIVE_DIR = resolveVindbLiveDir();
export const VINDB_SNAPSHOT_DIR = resolveVindbSnapshotDir();

const MODEL_NAMES = (
    PrismaNamespace.dmmf.datamodel.models as unknown as Array<{ name: string }>
).map((model) => model.name);

export type VindbScope = "live" | "snapshot";
export type VindbFileFormat = "vindb" | "legacy-json";

export type VindbCollectionSummary = {
    name: string;
    fileName: string;
    filePath: string;
    recordCount: number;
    updatedAt: string | null;
    checksum: string | null;
    sizeBytes: number;
    format: VindbFileFormat;
};

export type VindbManifestSummary = {
    payload: VindbManifestPayload;
    fileName: string;
    filePath: string;
    updatedAt: string;
    checksum: string | null;
    format: VindbFileFormat;
} | null;

export type VindbJournalSummary = {
    entryCount: number;
    fileName: string;
    filePath: string;
    updatedAt: string | null;
    checksum: string | null;
    format: VindbFileFormat;
} | null;

export type VindbSnapshotSummary = {
    key: string;
    directoryPath: string;
    collectionCount: number;
};

export type VindbCollectionPreview = {
    collection: VindbCollectionSummary;
    schema: VindbCollectionSchema | null;
    scope: VindbScope;
    snapshotKey: string | null;
    offset: number;
    limit: number;
    total: number;
    hasPrevious: boolean;
    hasNext: boolean;
    records: unknown[];
};

export type VindbOverview = {
    scope: VindbScope;
    snapshotKey: string | null;
    rootDir: string;
    liveDir: string;
    snapshotDir: string;
    extension: string;
    mime: string;
    manifest: VindbManifestSummary;
    journal: VindbJournalSummary;
    collections: VindbCollectionSummary[];
    snapshots: VindbSnapshotSummary[];
};

export type VindbDownloadTarget = {
    content: string;
    fileName: string;
    filePath: string;
    mime: string;
};

export const VINDB_DIRECT_OPERATIONS: VindbOperation[] = [
    "findUnique",
    "findUniqueOrThrow",
    "findFirst",
    "findFirstOrThrow",
    "findMany",
    "create",
    "createMany",
    "update",
    "updateMany",
    "upsert",
    "delete",
    "deleteMany",
    "count",
    "aggregate",
];

export type VindbRuntimeExecution = {
    model: string;
    operation: VindbOperation;
    args: unknown;
    preferPrimary?: boolean;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    Boolean(value) && typeof value === "object" && !Array.isArray(value);

const fileExists = async (filePath: string) => {
    try {
        await fs.access(filePath);
        return true;
    } catch {
        return false;
    }
};

const readText = (filePath: string) => fs.readFile(filePath, "utf8");
const readVindbText = async (filePath: string) =>
    decodeVindbText(await fs.readFile(filePath));

const getLegacyFileName = (name: string) => `${name}${LEGACY_JSON_EXTENSION}`;

const logVindbReadWarning = (context: string, error: unknown) => {
    const message =
        error instanceof Error && error.message
            ? error.message
            : String(error ?? "Unknown VinDB read error.");
    console.warn(`VinDB read warning (${context}): ${message}`);
};

const buildManifestPayloadFromLegacy = (raw: unknown): VindbManifestPayload => {
    const parsed = isPlainObject(raw) ? raw : {};
    const collections = Array.isArray(parsed.collections)
        ? parsed.collections
              .filter(isPlainObject)
              .map((entry) => ({
                  name: typeof entry.name === "string" ? entry.name : "unknown",
                  recordCount:
                      typeof entry.recordCount === "number" ? entry.recordCount : 0,
                  fileName:
                      typeof entry.fileName === "string"
                          ? entry.fileName
                          : getVindbFileName(
                                typeof entry.name === "string" ? entry.name : "unknown"
                            ),
              }))
        : [];

    return {
        updatedAt:
            typeof parsed.updatedAt === "string"
                ? parsed.updatedAt
                : new Date(0).toISOString(),
        lastPrimarySuccessAt:
            typeof parsed.lastPrimarySuccessAt === "string"
                ? parsed.lastPrimarySuccessAt
                : null,
        failoverActive: Boolean(parsed.failoverActive),
        lastSnapshotKey:
            typeof parsed.lastSnapshotKey === "string" ? parsed.lastSnapshotKey : "",
        journalDepth:
            typeof parsed.journalDepth === "number" ? parsed.journalDepth : 0,
        collections,
    };
};

const parseCollectionFile = (raw: string | Uint8Array) => {
    const parsed = parseVindbFile<VindbCollectionPayload>(raw);
    if (parsed.kind !== "collection") {
        throw new Error(`Expected a collection VinDB file, received ${parsed.kind}.`);
    }
    return parsed;
};

const parseJournalFile = (raw: string | Uint8Array) => {
    const parsed = parseVindbFile<VindbJournalPayload>(raw);
    if (parsed.kind !== "journal") {
        throw new Error(`Expected a journal VinDB file, received ${parsed.kind}.`);
    }
    return parsed;
};

const parseManifestFile = (raw: string | Uint8Array) => {
    const parsed = parseVindbFile<VindbManifestPayload>(raw);
    if (parsed.kind !== "manifest") {
        throw new Error(`Expected a manifest VinDB file, received ${parsed.kind}.`);
    }
    return parsed;
};

const resolveDataDirectory = async (scope: VindbScope, snapshotKey?: string | null) => {
    if (scope === "live") {
        return {
            scope,
            snapshotKey: null,
            directoryPath: VINDB_LIVE_DIR,
        };
    }

    const resolvedSnapshotKey = await resolveVindbSnapshotKey(snapshotKey);
    return {
        scope,
        snapshotKey: resolvedSnapshotKey,
        directoryPath: resolvedSnapshotKey
            ? path.join(VINDB_SNAPSHOT_DIR, resolvedSnapshotKey)
            : VINDB_SNAPSHOT_DIR,
    };
};

const listCollectionFiles = async (directoryPath: string) => {
    try {
        const entries = await fs.readdir(directoryPath, { withFileTypes: true });
        return entries
            .filter((entry) => entry.isFile())
            .map((entry) => entry.name)
            .filter((name) => {
                if (name === getVindbFileName(MANIFEST_BASENAME)) return false;
                if (name === getLegacyFileName(MANIFEST_BASENAME)) return false;
                if (name === getVindbFileName(JOURNAL_BASENAME)) return false;
                if (name === getLegacyFileName(JOURNAL_BASENAME)) return false;
                return isVindbFileName(name) || name.endsWith(LEGACY_JSON_EXTENSION);
            });
    } catch {
        return [];
    }
};

const resolveCollectionNames = async (directoryPath: string) => {
    const names = new Set<string>();

    for (const fileName of await listCollectionFiles(directoryPath)) {
        if (isVindbFileName(fileName)) {
            names.add(stripVindbExtension(fileName));
            continue;
        }
        if (fileName.endsWith(LEGACY_JSON_EXTENSION)) {
            names.add(fileName.slice(0, -LEGACY_JSON_EXTENSION.length));
        }
    }

    // Sharded collections are subdirectories holding a partition manifest.
    try {
        const entries = await fs.readdir(directoryPath, { withFileTypes: true });
        await Promise.all(
            entries
                .filter((entry) => entry.isDirectory())
                .map(async (entry) => {
                    if (
                        await fileExists(
                            path.join(directoryPath, entry.name, SHARD_MANIFEST_FILE)
                        )
                    ) {
                        names.add(entry.name);
                    }
                })
        );
    } catch {
        // Directory unreadable, fall back to the file-based names only.
    }

    return Array.from(names).sort((left, right) => {
        const leftIndex = MODEL_NAMES.indexOf(left);
        const rightIndex = MODEL_NAMES.indexOf(right);
        if (leftIndex >= 0 && rightIndex >= 0) return leftIndex - rightIndex;
        if (leftIndex >= 0) return -1;
        if (rightIndex >= 0) return 1;
        return left.localeCompare(right);
    });
};

const readCollectionSummary = async (
    directoryPath: string,
    collectionName: string
): Promise<VindbCollectionSummary | null> => {
    const vindbPath = path.join(directoryPath, getVindbFileName(collectionName));
    if (await fileExists(vindbPath)) {
        try {
            const [raw, stats] = await Promise.all([
                fs.readFile(vindbPath),
                fs.stat(vindbPath),
            ]);
            const parsed = parseCollectionFile(raw);
            return {
                name: collectionName,
                fileName: path.basename(vindbPath),
                filePath: vindbPath,
                recordCount: parsed.payload.recordCount,
                updatedAt: parsed.updatedAt,
                checksum: parsed.checksum,
                sizeBytes: stats.size,
                format: "vindb",
            };
        } catch (error) {
            logVindbReadWarning(`collection summary ${collectionName}`, error);
        }
    }

    const legacyPath = path.join(directoryPath, getLegacyFileName(collectionName));
    if (await fileExists(legacyPath)) {
        const [raw, stats] = await Promise.all([
            readText(legacyPath),
            fs.stat(legacyPath),
        ]);
        const parsed = JSON.parse(raw) as unknown;
        const records = Array.isArray(parsed) ? parsed : [];
        return {
            name: collectionName,
            fileName: path.basename(legacyPath),
            filePath: legacyPath,
            recordCount: records.length,
            updatedAt: null,
            checksum: null,
            sizeBytes: stats.size,
            format: "legacy-json",
        };
    }

    return null;
};

// Cheap summary for overview listings: avoids a full parse of every collection
// file. Falls back to the full (legacy-aware) summary reader when the fast path
// can't extract a record count (e.g. legacy `.json` collections).
const readCollectionSummaryFast = async (
    directoryPath: string,
    collectionName: string
): Promise<VindbCollectionSummary | null> => {
    // Sharded collection: summarize from the partition manifest only (no shard
    // reads), which already carries the exact record count.
    const shardDir = path.join(directoryPath, collectionName);
    const shardManifest = await readShardManifest(shardDir).catch(() => null);
    if (shardManifest) {
        return {
            name: collectionName,
            fileName: collectionName,
            filePath: shardDir,
            recordCount: shardManifest.recordCount,
            updatedAt: shardManifest.updatedAt,
            checksum: null,
            sizeBytes: 0,
            format: "vindb",
        };
    }

    const vindbPath = path.join(directoryPath, getVindbFileName(collectionName));
    try {
        const [stats, header] = await Promise.all([
            fs.stat(vindbPath),
            readFileHeaderText(vindbPath),
        ]);
        const recordCount = extractVindbHeaderNumber(header, "recordCount");
        if (recordCount != null) {
            return {
                name: collectionName,
                fileName: path.basename(vindbPath),
                filePath: vindbPath,
                recordCount,
                // The envelope `updatedAt` sorts after the records array, so it
                // is not in the header slice; the file mtime is an accurate and
                // free proxy for when the collection was last persisted.
                updatedAt: stats.mtime.toISOString(),
                checksum: extractVindbHeaderString(header, "checksum"),
                sizeBytes: stats.size,
                format: "vindb",
            };
        }
    } catch (error) {
        logVindbReadWarning(`collection summary (fast) ${collectionName}`, error);
    }

    return readCollectionSummary(directoryPath, collectionName);
};

type VindbCollectionBundle = {
    summary: VindbCollectionSummary;
    records: unknown[];
    schema: VindbCollectionSchema | null;
};

// Single read+parse of a collection file, returning everything the preview
// needs (summary, records, schema). Previously the preview read and parsed the
// same file three separate times (summary + records + schema).
const readCollectionBundle = async (
    directoryPath: string,
    collectionName: string
): Promise<VindbCollectionBundle | null> => {
    // Sharded collection: merge all shards back into a record list.
    const shardDir = path.join(directoryPath, collectionName);
    const sharded = await readShardedCollection(shardDir).catch(() => null);
    if (sharded) {
        return {
            summary: {
                name: collectionName,
                fileName: collectionName,
                filePath: shardDir,
                recordCount: sharded.manifest.recordCount,
                updatedAt: sharded.manifest.updatedAt,
                checksum: null,
                sizeBytes: 0,
                format: "vindb",
            },
            records: sharded.records,
            schema: buildVindbCollectionSchema(collectionName),
        };
    }

    const vindbPath = path.join(directoryPath, getVindbFileName(collectionName));
    if (await fileExists(vindbPath)) {
        try {
            const [raw, stats] = await Promise.all([
                fs.readFile(vindbPath),
                fs.stat(vindbPath),
            ]);
            const parsed = parseCollectionFile(raw);
            return {
                summary: {
                    name: collectionName,
                    fileName: path.basename(vindbPath),
                    filePath: vindbPath,
                    recordCount: parsed.payload.recordCount,
                    updatedAt: parsed.updatedAt,
                    checksum: parsed.checksum,
                    sizeBytes: stats.size,
                    format: "vindb",
                },
                records: parsed.payload.records,
                schema:
                    parsed.payload.schema ??
                    buildVindbCollectionSchema(collectionName),
            };
        } catch (error) {
            logVindbReadWarning(`collection bundle ${collectionName}`, error);
        }
    }

    const legacyPath = path.join(directoryPath, getLegacyFileName(collectionName));
    if (await fileExists(legacyPath)) {
        const [raw, stats] = await Promise.all([
            readText(legacyPath),
            fs.stat(legacyPath),
        ]);
        const parsed = JSON.parse(raw) as unknown;
        const records = Array.isArray(parsed) ? parsed : [];
        return {
            summary: {
                name: collectionName,
                fileName: path.basename(legacyPath),
                filePath: legacyPath,
                recordCount: records.length,
                updatedAt: null,
                checksum: null,
                sizeBytes: stats.size,
                format: "legacy-json",
            },
            records,
            schema: buildVindbCollectionSchema(collectionName),
        };
    }

    return null;
};

const readManifestSummary = async (directoryPath: string): Promise<VindbManifestSummary> => {
    const vindbPath = path.join(directoryPath, getVindbFileName(MANIFEST_BASENAME));
    if (await fileExists(vindbPath)) {
        try {
            const raw = await fs.readFile(vindbPath);
            const parsed = parseManifestFile(raw);
            return {
                payload: parsed.payload,
                fileName: path.basename(vindbPath),
                filePath: vindbPath,
                updatedAt: parsed.updatedAt,
                checksum: parsed.checksum,
                format: "vindb",
            };
        } catch (error) {
            logVindbReadWarning("manifest summary", error);
        }
    }

    const legacyPath = path.join(directoryPath, getLegacyFileName(MANIFEST_BASENAME));
    if (await fileExists(legacyPath)) {
        const raw = await readText(legacyPath);
        return {
            payload: buildManifestPayloadFromLegacy(JSON.parse(raw)),
            fileName: path.basename(legacyPath),
            filePath: legacyPath,
            updatedAt: new Date(0).toISOString(),
            checksum: null,
            format: "legacy-json",
        };
    }

    return null;
};

const readJournalSummary = async (directoryPath: string): Promise<VindbJournalSummary> => {
    const vindbPath = path.join(directoryPath, getVindbFileName(JOURNAL_BASENAME));
    if (await fileExists(vindbPath)) {
        try {
            const raw = await fs.readFile(vindbPath);
            const parsed = parseJournalFile(raw);
            return {
                entryCount: parsed.payload.entryCount,
                fileName: path.basename(vindbPath),
                filePath: vindbPath,
                updatedAt: parsed.updatedAt,
                checksum: parsed.checksum,
                format: "vindb",
            };
        } catch (error) {
            logVindbReadWarning("journal summary", error);
        }
    }

    const legacyPath = path.join(directoryPath, getLegacyFileName(JOURNAL_BASENAME));
    if (await fileExists(legacyPath)) {
        const raw = await readText(legacyPath);
        const parsed = JSON.parse(raw) as unknown;
        const entries = Array.isArray(parsed) ? parsed : [];
        return {
            entryCount: entries.length,
            fileName: path.basename(legacyPath),
            filePath: legacyPath,
            updatedAt: null,
            checksum: null,
            format: "legacy-json",
        };
    }

    return null;
};

export const normalizeVindbScope = (value: unknown): VindbScope =>
    value === "snapshot" ? "snapshot" : "live";

export const listVindbSnapshots = async (): Promise<VindbSnapshotSummary[]> => {
    try {
        const entries = await fs.readdir(VINDB_SNAPSHOT_DIR, { withFileTypes: true });
        const snapshots = await Promise.all(
            entries
                .filter((entry) => entry.isDirectory())
                .map(async (entry) => ({
                    key: entry.name,
                    directoryPath: path.join(VINDB_SNAPSHOT_DIR, entry.name),
                    collectionCount: (await resolveCollectionNames(
                        path.join(VINDB_SNAPSHOT_DIR, entry.name)
                    )).length,
                }))
        );

        return snapshots.sort((left, right) => right.key.localeCompare(left.key));
    } catch {
        return [];
    }
};

export const resolveVindbSnapshotKey = async (requested?: string | null) => {
    const snapshots = await listVindbSnapshots();
    if (!snapshots.length) return null;
    if (requested && snapshots.some((entry) => entry.key === requested)) {
        return requested;
    }
    return snapshots[0]!.key;
};

export const loadVindbOverview = async (input?: {
    scope?: VindbScope;
    snapshotKey?: string | null;
}): Promise<VindbOverview> => {
    const scope = normalizeVindbScope(input?.scope);
    const snapshots = await listVindbSnapshots();
    const dataDirectory = await resolveDataDirectory(scope, input?.snapshotKey);
    const manifest = await readManifestSummary(dataDirectory.directoryPath);
    const journal = await readJournalSummary(dataDirectory.directoryPath);
    const collectionNames = await resolveCollectionNames(dataDirectory.directoryPath);
    const collections = (
        await Promise.all(
            collectionNames.map((name) =>
                readCollectionSummaryFast(dataDirectory.directoryPath, name)
            )
        )
    ).filter((entry): entry is VindbCollectionSummary => Boolean(entry));

    return {
        scope,
        snapshotKey: dataDirectory.snapshotKey,
        rootDir: VINDB_ROOT_DIR,
        liveDir: VINDB_LIVE_DIR,
        snapshotDir: VINDB_SNAPSHOT_DIR,
        extension: VINDB_EXTENSION,
        mime: VINDB_MIME,
        manifest,
        journal,
        collections,
        snapshots,
    };
};

export const loadVindbCollectionPreview = async (input: {
    scope?: VindbScope;
    snapshotKey?: string | null;
    collection: string;
    offset?: number;
    limit?: number;
}): Promise<VindbCollectionPreview | null> => {
    const scope = normalizeVindbScope(input.scope);
    const dataDirectory = await resolveDataDirectory(scope, input.snapshotKey);
    const bundle = await readCollectionBundle(
        dataDirectory.directoryPath,
        input.collection
    );
    if (!bundle) return null;

    const records = bundle.records;
    const offset = Math.max(0, Number(input.offset) || 0);
    const limit = Math.max(1, Math.min(100, Number(input.limit) || 25));
    const slice = records.slice(offset, offset + limit);

    return {
        collection: bundle.summary,
        schema: bundle.schema,
        scope,
        snapshotKey: dataDirectory.snapshotKey,
        offset,
        limit,
        total: records.length,
        hasPrevious: offset > 0,
        hasNext: offset + limit < records.length,
        records: slice,
    };
};

export const loadVindbDashboard = async (input?: {
    scope?: VindbScope;
    snapshotKey?: string | null;
    collection?: string | null;
    offset?: number;
    limit?: number;
}): Promise<{
    overview: VindbOverview;
    preview: VindbCollectionPreview | null;
    activeCollection: string | null;
}> => {
    const overview = await loadVindbOverview(input);
    const activeCollection =
        typeof input?.collection === "string" &&
        overview.collections.some((entry) => entry.name === input.collection)
            ? input.collection
            : overview.collections[0]?.name ?? null;

    const preview = activeCollection
        ? await loadVindbCollectionPreview({
              scope: overview.scope,
              snapshotKey: overview.snapshotKey,
              collection: activeCollection,
              offset: input?.offset,
              limit: input?.limit,
          })
        : null;

    return {
        overview,
        preview,
        activeCollection,
    };
};

export const resolveVindbDownload = async (input: {
    scope?: VindbScope;
    snapshotKey?: string | null;
    kind: "collection" | "manifest" | "journal";
    collection?: string | null;
}): Promise<VindbDownloadTarget | null> => {
    const scope = normalizeVindbScope(input.scope);
    const dataDirectory = await resolveDataDirectory(scope, input.snapshotKey);

    let baseName = MANIFEST_BASENAME;
    if (input.kind === "journal") {
        baseName = JOURNAL_BASENAME;
    } else if (input.kind === "collection") {
        if (!input.collection) return null;
        baseName = input.collection;
    }

    const vindbPath = path.join(dataDirectory.directoryPath, getVindbFileName(baseName));
    if (await fileExists(vindbPath)) {
        const raw = await readVindbText(vindbPath);
        if (input.kind === "collection" && input.collection) {
            try {
                const parsed = parseCollectionFile(raw);
                const schema =
                    parsed.payload.schema ?? buildVindbCollectionSchema(input.collection);
                return {
                    content:
                        schema && !parsed.payload.schema
                            ? encodeVindbFile(
                                  createVindbCollectionFile({
                                      collection: input.collection,
                                      records: parsed.payload.records,
                                      schema,
                                      createdAt: parsed.createdAt,
                                      updatedAt: parsed.updatedAt,
                                  })
                              )
                            : raw,
                    fileName: path.basename(vindbPath),
                    filePath: vindbPath,
                    mime: VINDB_MIME,
                };
            } catch (error) {
                logVindbReadWarning(`collection download ${input.collection}`, error);
            }
        }

        return {
            content: raw,
            fileName: path.basename(vindbPath),
            filePath: vindbPath,
            mime: VINDB_MIME,
        };
    }

    const legacyPath = path.join(dataDirectory.directoryPath, getLegacyFileName(baseName));
    if (await fileExists(legacyPath)) {
        if (input.kind === "collection" && input.collection) {
            const raw = await readText(legacyPath);
            const parsed = JSON.parse(raw) as unknown;
            const records = Array.isArray(parsed) ? parsed : [];
            return {
                content: encodeVindbFile(
                    createVindbCollectionFile({
                        collection: input.collection,
                        records,
                        schema: buildVindbCollectionSchema(input.collection),
                    })
                ),
                fileName: getVindbFileName(input.collection),
                filePath: legacyPath,
                mime: VINDB_MIME,
            };
        }
        return {
            content: await readText(legacyPath),
            fileName: path.basename(legacyPath),
            filePath: legacyPath,
            mime: "application/json",
        };
    }

    return null;
};

export const loadVindbRuntimeStatus = async () => {
    const [engineStatus, overview] = await Promise.all([
        VindbDatabase.getStatus(),
        loadVindbOverview({ scope: "live" }),
    ]);

    return {
        ...engineStatus,
        extension: VINDB_EXTENSION,
        mime: VINDB_MIME,
        supportedOperations: VINDB_DIRECT_OPERATIONS,
        liveCollections: overview.collections,
        manifest: overview.manifest,
        journal: overview.journal,
    };
};

export const executeVindbOperation = async (input: VindbRuntimeExecution) => {
    if (!VINDB_DIRECT_OPERATIONS.includes(input.operation)) {
        throw new Error(`Unsupported VinDB operation: ${input.operation}`);
    }

    const execution = await VindbDatabase.execute(
        input.model,
        input.operation,
        input.args,
        {
            preferPrimary: Boolean(input.preferPrimary),
        }
    );

    return {
        ...execution,
        status: await VindbDatabase.getStatus(),
    };
};

export const triggerVindbPrimarySync = async () =>
    VindbDatabase.forceSynchronizeAllFromPrimary();

export const triggerVindbReplay = async () =>
    VindbDatabase.forceReplayJournal();

export const triggerVindbSnapshot = async (snapshotKey?: string | null) =>
    VindbDatabase.forceSnapshot(snapshotKey ?? undefined);
