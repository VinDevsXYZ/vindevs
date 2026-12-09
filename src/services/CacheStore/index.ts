import { promises as fs } from "node:fs";
import path from "node:path";
import {
    createVindbCollectionFile,
    createVindbManifestFile,
    encodeVindbFile,
    getVindbFileName,
    parseVindbFile,
    type VindbCollectionPayload,
    type VindbManifestPayload,
} from "../../../packages/vindb/src/index.ts";
import {
    isMissingJsonFileError,
    writeTextFileAtomic,
} from "@/utils/jsonPersistence";
import {
    resolveVindbCacheLiveDir,
    resolveVindbCacheRootDir,
} from "@/utils/cachePaths";

const MANIFEST_BASENAME = "manifest";

const CACHE_ROOT_DIR = resolveVindbCacheRootDir();
const CACHE_LIVE_DIR = resolveVindbCacheLiveDir();
const MANIFEST_PATH = path.join(
    CACHE_LIVE_DIR,
    getVindbFileName(MANIFEST_BASENAME)
);

type CacheSerializable =
    | null
    | boolean
    | number
    | string
    | CacheSerializable[]
    | { [key: string]: CacheSerializable };

type SerializedValue =
    | CacheSerializable
    | { $date: string }
    | { $bigint: string }
    | SerializedValue[]
    | { [key: string]: SerializedValue };

export type PersistentCacheEntry<T> = {
    key: string;
    value: T;
    updatedAt: string;
    expiresAt: string | null;
    staleUntil: string | null;
    version: number;
    tags: string[];
};

type SerializedCacheEntry = Omit<PersistentCacheEntry<unknown>, "value"> & {
    value: SerializedValue;
};

type NamespaceState = {
    loaded: boolean;
    entries: Map<string, PersistentCacheEntry<unknown>>;
};

type PersistedCollectionMeta = {
    fileName: string;
    recordCount: number;
};

export type PersistentCacheSetOptions = {
    ttlMs?: number | null;
    staleTtlMs?: number | null;
    tags?: string[];
    version?: number;
};

export type PersistentCacheGetOptions = {
    allowStale?: boolean;
};

export type PersistentCacheGetOrLoadOptions = PersistentCacheSetOptions & {
    persistNull?: boolean;
    allowStaleOnError?: boolean;
    useStaleIfLoaderReturnsNull?: boolean;
};

export type PersistentCacheReplaceEntry<T> = PersistentCacheSetOptions & {
    key: string;
    value: T;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    Boolean(value) &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    !(value instanceof Date);

const normalizeTags = (tags?: string[]) =>
    Array.from(
        new Set(
            (tags ?? [])
                .filter((tag): tag is string => typeof tag === "string")
                .map((tag) => tag.trim())
                .filter((tag) => tag.length > 0)
        )
    ).sort((left, right) => left.localeCompare(right));

const toSerializable = (value: unknown): SerializedValue => {
    if (value instanceof Date) {
        return { $date: value.toISOString() };
    }

    if (typeof value === "bigint") {
        return { $bigint: value.toString() };
    }

    if (Array.isArray(value)) {
        return value.map((item) => toSerializable(item));
    }

    if (isPlainObject(value)) {
        return Object.fromEntries(
            Object.entries(value).map(([key, entry]) => [
                key,
                toSerializable(entry),
            ])
        );
    }

    return value as CacheSerializable;
};

const fromSerializable = (value: SerializedValue): unknown => {
    if (Array.isArray(value)) {
        return value.map((entry) => fromSerializable(entry));
    }

    if (isPlainObject(value)) {
        if (
            Object.keys(value).length === 1 &&
            "$date" in value &&
            typeof value.$date === "string"
        ) {
            const parsed = new Date(value.$date);
            return Number.isFinite(parsed.getTime()) ? parsed : value.$date;
        }

        if (
            Object.keys(value).length === 1 &&
            "$bigint" in value &&
            typeof value.$bigint === "string"
        ) {
            try {
                return BigInt(value.$bigint);
            } catch {
                return value.$bigint;
            }
        }

        return Object.fromEntries(
            Object.entries(value).map(([key, entry]) => [
                key,
                fromSerializable(entry as SerializedValue),
            ])
        );
    }

    return value;
};

const resolveFutureIso = (durationMs?: number | null) => {
    if (typeof durationMs !== "number" || !Number.isFinite(durationMs)) {
        return null;
    }

    return new Date(Date.now() + Math.max(0, durationMs)).toISOString();
};

const isStaleCapable = (entry: PersistentCacheEntry<unknown>, now: number) => {
    if (!entry.expiresAt) return false;
    const expiresAt = Date.parse(entry.expiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt > now) return false;
    if (!entry.staleUntil) return false;
    const staleUntil = Date.parse(entry.staleUntil);
    return Number.isFinite(staleUntil) && staleUntil > now;
};

const isUsableEntry = (
    entry: PersistentCacheEntry<unknown>,
    now: number,
    allowStale: boolean
) => {
    if (!entry.expiresAt) return true;
    const expiresAt = Date.parse(entry.expiresAt);
    if (!Number.isFinite(expiresAt)) return true;
    if (expiresAt > now) return true;
    return allowStale && isStaleCapable(entry, now);
};

const isFullyExpired = (entry: PersistentCacheEntry<unknown>, now: number) => {
    if (!entry.expiresAt) return false;
    const expiresAt = Date.parse(entry.expiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt > now) return false;
    if (!entry.staleUntil) return true;
    const staleUntil = Date.parse(entry.staleUntil);
    return !Number.isFinite(staleUntil) || staleUntil <= now;
};

const isSerializedCacheEntry = (
    value: unknown
): value is SerializedCacheEntry => {
    if (!isPlainObject(value)) return false;
    return (
        typeof value.key === "string" &&
        typeof value.updatedAt === "string" &&
        (typeof value.expiresAt === "string" || value.expiresAt === null) &&
        (typeof value.staleUntil === "string" || value.staleUntil === null) &&
        typeof value.version === "number" &&
        Array.isArray(value.tags)
    );
};

class PersistentCacheStore {
    private readonly namespaces = new Map<string, NamespaceState>();
    private readonly collectionMeta = new Map<string, PersistedCollectionMeta>();
    private manifestLoaded = false;
    private ioQueue: Promise<void> = Promise.resolve();

    private getNamespacePath(namespace: string) {
        return path.join(CACHE_LIVE_DIR, getVindbFileName(namespace));
    }

    private async ensureManifestLoaded() {
        if (this.manifestLoaded) return;

        this.manifestLoaded = true;
        await fs.mkdir(CACHE_LIVE_DIR, { recursive: true });

        try {
            const parsed = parseVindbFile<VindbManifestPayload>(
                await fs.readFile(MANIFEST_PATH)
            );
            if (parsed.kind !== "manifest") {
                throw new Error(
                    `Expected cache manifest, received ${parsed.kind}.`
                );
            }

            this.collectionMeta.clear();
            for (const entry of parsed.payload.collections) {
                if (
                    typeof entry.name !== "string" ||
                    typeof entry.fileName !== "string" ||
                    typeof entry.recordCount !== "number"
                ) {
                    continue;
                }

                this.collectionMeta.set(entry.name, {
                    fileName: entry.fileName,
                    recordCount: entry.recordCount,
                });
            }
        } catch (error) {
            if (isMissingJsonFileError(error)) return;
            console.warn("Failed to load VinDB cache manifest:", error);
        }
    }

    private pruneExpiredEntries(namespace: string, state: NamespaceState) {
        const now = Date.now();
        let changed = false;

        for (const [key, entry] of state.entries.entries()) {
            if (!isFullyExpired(entry, now)) continue;
            state.entries.delete(key);
            changed = true;
        }

        if (changed) {
            this.collectionMeta.set(namespace, {
                fileName: getVindbFileName(namespace),
                recordCount: state.entries.size,
            });
        }

        return changed;
    }

    private async loadNamespace(namespace: string) {
        await this.ensureManifestLoaded();

        const existing = this.namespaces.get(namespace);
        if (existing?.loaded) {
            if (this.pruneExpiredEntries(namespace, existing)) {
                void this.persistNamespace(namespace);
            }
            return existing;
        }

        const state =
            existing ??
            ({
                loaded: false,
                entries: new Map<string, PersistentCacheEntry<unknown>>(),
            } satisfies NamespaceState);
        state.entries.clear();

        try {
            const parsed = parseVindbFile<
                VindbCollectionPayload<SerializedCacheEntry>
            >(await fs.readFile(this.getNamespacePath(namespace)));
            if (parsed.kind !== "collection") {
                throw new Error(
                    `Expected cache collection for ${namespace}, received ${parsed.kind}.`
                );
            }

            for (const record of parsed.payload.records) {
                if (!isSerializedCacheEntry(record)) continue;
                state.entries.set(record.key, {
                    key: record.key,
                    value: fromSerializable(record.value),
                    updatedAt: record.updatedAt,
                    expiresAt: record.expiresAt,
                    staleUntil: record.staleUntil,
                    version: record.version,
                    tags: normalizeTags(record.tags),
                });
            }

            this.collectionMeta.set(namespace, {
                fileName: getVindbFileName(namespace),
                recordCount: state.entries.size,
            });
        } catch (error) {
            if (!isMissingJsonFileError(error)) {
                console.warn(
                    `Failed to load VinDB cache namespace "${namespace}":`,
                    error
                );
            }
        }

        state.loaded = true;
        this.namespaces.set(namespace, state);

        if (this.pruneExpiredEntries(namespace, state)) {
            void this.persistNamespace(namespace);
        }

        return state;
    }

    private buildEntry<T>(
        key: string,
        value: T,
        options?: PersistentCacheSetOptions
    ): PersistentCacheEntry<T> {
        const updatedAt = new Date().toISOString();
        return {
            key,
            value,
            updatedAt,
            expiresAt: resolveFutureIso(options?.ttlMs),
            staleUntil: resolveFutureIso(
                typeof options?.staleTtlMs === "number"
                    ? (options.ttlMs ?? 0) + options.staleTtlMs
                    : null
            ),
            version: options?.version ?? 1,
            tags: normalizeTags(options?.tags),
        };
    }

    private async writeManifest(updatedAt: string) {
        const collections = Array.from(this.collectionMeta.entries())
            .map(([name, entry]) => ({
                name,
                fileName: entry.fileName,
                recordCount: entry.recordCount,
            }))
            .sort((left, right) => left.name.localeCompare(right.name));

        await writeTextFileAtomic(
            MANIFEST_PATH,
            encodeVindbFile(
                createVindbManifestFile({
                    payload: {
                        updatedAt,
                        lastPrimarySuccessAt: null,
                        failoverActive: false,
                        lastSnapshotKey: "",
                        journalDepth: 0,
                        collections,
                    },
                    updatedAt,
                })
            )
        );
    }

    private async persistNamespace(namespace: string) {
        const state = await this.loadNamespace(namespace);
        this.pruneExpiredEntries(namespace, state);

        const records = Array.from(state.entries.values())
            .sort((left, right) => left.key.localeCompare(right.key))
            .map<SerializedCacheEntry>((entry) => ({
                key: entry.key,
                value: toSerializable(entry.value),
                updatedAt: entry.updatedAt,
                expiresAt: entry.expiresAt,
                staleUntil: entry.staleUntil,
                version: entry.version,
                tags: normalizeTags(entry.tags),
            }));

        this.collectionMeta.set(namespace, {
            fileName: getVindbFileName(namespace),
            recordCount: records.length,
        });

        return this.queueWrite(async () => {
            await fs.mkdir(CACHE_LIVE_DIR, { recursive: true });
            const updatedAt = new Date().toISOString();

            await writeTextFileAtomic(
                this.getNamespacePath(namespace),
                encodeVindbFile(
                    createVindbCollectionFile({
                        collection: namespace,
                        records,
                        updatedAt,
                    })
                )
            );
            await this.writeManifest(updatedAt);
        });
    }

    private queueWrite(task: () => Promise<void>) {
        const next = this.ioQueue.then(task, task);
        this.ioQueue = next.then(
            () => undefined,
            () => undefined
        );
        return next;
    }

    async get<T>(
        namespace: string,
        key: string,
        options?: PersistentCacheGetOptions
    ) {
        const entry = await this.getEntry<T>(namespace, key, options);
        return entry?.value ?? null;
    }

    private async getEntry<T>(
        namespace: string,
        key: string,
        options?: PersistentCacheGetOptions
    ) {
        const state = await this.loadNamespace(namespace);
        const entry = state.entries.get(key) as PersistentCacheEntry<T> | undefined;
        if (!entry) return null;
        if (!isUsableEntry(entry, Date.now(), options?.allowStale ?? false)) {
            return null;
        }
        return entry;
    }

    async getEntries<T>(
        namespace: string,
        options?: PersistentCacheGetOptions
    ) {
        const state = await this.loadNamespace(namespace);
        const now = Date.now();
        return Array.from(state.entries.values())
            .filter((entry) =>
                isUsableEntry(entry, now, options?.allowStale ?? false)
            )
            .map((entry) => entry as PersistentCacheEntry<T>);
    }

    async set<T>(
        namespace: string,
        key: string,
        value: T,
        options?: PersistentCacheSetOptions
    ) {
        const state = await this.loadNamespace(namespace);
        const entry = this.buildEntry(key, value, options);
        state.entries.set(key, entry);
        await this.persistNamespace(namespace);
        return value;
    }

    async replaceNamespace<T>(
        namespace: string,
        entries: PersistentCacheReplaceEntry<T>[]
    ) {
        const state = await this.loadNamespace(namespace);
        state.entries.clear();

        for (const entry of entries) {
            state.entries.set(
                entry.key,
                this.buildEntry(entry.key, entry.value, entry)
            );
        }

        await this.persistNamespace(namespace);
    }

    async delete(namespace: string, key: string) {
        const state = await this.loadNamespace(namespace);
        if (!state.entries.delete(key)) return;
        await this.persistNamespace(namespace);
    }

    async getOrLoad<T>(
        namespace: string,
        key: string,
        loader: () => Promise<T>,
        options?: PersistentCacheGetOrLoadOptions
    ) {
        const fresh = await this.getEntry<T>(namespace, key);
        if (fresh) return fresh.value;

        const stale =
            options?.allowStaleOnError || options?.useStaleIfLoaderReturnsNull
                ? await this.getEntry<T>(namespace, key, { allowStale: true })
                : null;

        try {
            const loaded = await loader();
            if (loaded === null) {
                if (
                    stale &&
                    options?.useStaleIfLoaderReturnsNull === true
                ) {
                    return stale.value;
                }

                if (options?.persistNull) {
                    await this.set(namespace, key, loaded, options);
                }

                return loaded;
            }

            await this.set(namespace, key, loaded, options);
            return loaded;
        } catch (error) {
            if (stale && options?.allowStaleOnError) {
                return stale.value;
            }
            throw error;
        }
    }
}

export const persistentCacheStore = new PersistentCacheStore();
export { CACHE_ROOT_DIR as VINDB_CACHE_ROOT_DIR, CACHE_LIVE_DIR as VINDB_CACHE_LIVE_DIR };
