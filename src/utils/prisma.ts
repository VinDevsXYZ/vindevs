import { AsyncLocalStorage } from "node:async_hooks";
import { Prisma as PrismaNamespace, PrismaClient } from "@/../generated/prisma";
import { customAlphabet } from "nanoid";
import { logMessage, type LogType } from "./logger";
import { FallbackDatabase } from "./fallbackDatabase";

const PRISMA_CONNECTIVITY_ERROR_CODES = new Set([
    "P1001",
    "P1002",
    "P1017",
]);

const PRISMA_CONNECTIVITY_MARKERS = [
    "server selection timeout",
    "no available servers",
    "replicasetnoprimary",
    "i/o error: timed out",
    "can't reach database server",
    "connection timed out",
    "connection refused",
    "socket timeout",
    "timed out",
];

const prismaErrorThrottle = new Map<string, number>();
const prismaContext = new AsyncLocalStorage<{ inTransaction?: boolean }>();

const PRISMA_READ_CACHE_OPERATIONS = new Set([
    "findUnique",
    "findUniqueOrThrow",
    "findFirst",
    "findFirstOrThrow",
    "findMany",
    "count",
    "aggregate",
]);

const PRISMA_WRITE_OPERATIONS = new Set([
    "create",
    "createMany",
    "update",
    "updateMany",
    "upsert",
    "delete",
    "deleteMany",
]);

const lowerFirst = (value: string) =>
    value.length ? value[0]!.toLowerCase() + value.slice(1) : value;

const normalizeModelName = (value: string | undefined) =>
    value ? lowerFirst(value) : "";

const getEnvBoolean = (key: string, fallback: boolean) => {
    const raw = process.env[key]?.trim();
    if (!raw) return fallback;
    return /^(1|true|yes|on)$/i.test(raw)
        ? true
        : /^(0|false|no|off)$/i.test(raw)
          ? false
          : fallback;
};

const getEnvPositiveInt = (key: string, fallback: number) => {
    const value = Number.parseInt(process.env[key]?.trim() ?? "", 10);
    return Number.isInteger(value) && value > 0 ? value : fallback;
};

const parseModelList = (value: string | undefined) =>
    new Set(
        value
            ?.split(/[,\s]+/)
            .map((entry) => normalizeModelName(entry.trim()))
            .filter(Boolean) ?? []
    );

const ALL_PRISMA_MODELS = new Set(
    PrismaNamespace.dmmf.datamodel.models.map((model) => lowerFirst(model.name))
);

const PRISMA_READ_CACHE_ENABLED = getEnvBoolean("PRISMA_READ_CACHE_ENABLED", true);
const PRISMA_READ_CACHE_TTL_MS = getEnvPositiveInt(
    "PRISMA_READ_CACHE_TTL_MS",
    5_000
);
const PRISMA_READ_CACHE_MAX_ENTRIES = getEnvPositiveInt(
    "PRISMA_READ_CACHE_MAX_ENTRIES",
    2_000
);
const PRISMA_READ_CACHE_MODELS = parseModelList(process.env.PRISMA_READ_CACHE_MODELS);
const PRISMA_READ_CACHE_DISABLED_MODELS = parseModelList(
    process.env.PRISMA_READ_CACHE_DISABLED_MODELS
);

type PrismaReadCacheEntry = {
    expiresAt: number;
    model: string;
    value: Promise<unknown>;
};

const stableSerialize = (value: unknown): string => {
    if (value instanceof Date) {
        return `{"$date":${JSON.stringify(value.toISOString())}}`;
    }
    if (typeof value === "bigint") {
        return `{"$bigint":${JSON.stringify(value.toString())}}`;
    }
    if (typeof value === "undefined") return '"$undefined"';
    if (Array.isArray(value)) {
        return `[${value.map((entry) => stableSerialize(entry)).join(",")}]`;
    }
    if (value && typeof value === "object") {
        return `{${Object.keys(value)
            .sort((left, right) => left.localeCompare(right))
            .map(
                (key) =>
                    `${JSON.stringify(key)}:${stableSerialize(
                        (value as Record<string, unknown>)[key]
                    )}`
            )
            .join(",")}}`;
    }
    return JSON.stringify(value);
};

const prismaReadCache = new Map<string, PrismaReadCacheEntry>();

const isModelCacheable = (model: string) =>
    PRISMA_READ_CACHE_ENABLED &&
    ALL_PRISMA_MODELS.has(model) &&
    !PRISMA_READ_CACHE_DISABLED_MODELS.has(model) &&
    (PRISMA_READ_CACHE_MODELS.size === 0 || PRISMA_READ_CACHE_MODELS.has(model));

const createReadCacheKey = (model: string, operation: string, args: unknown) =>
    `${model}:${operation}:${stableSerialize(args ?? {})}`;

const pruneExpiredPrismaReadCache = (now = Date.now()) => {
    for (const [key, entry] of prismaReadCache) {
        if (entry.expiresAt <= now) {
            prismaReadCache.delete(key);
        }
    }
};

const trimPrismaReadCache = () => {
    while (prismaReadCache.size > PRISMA_READ_CACHE_MAX_ENTRIES) {
        const oldestKey = prismaReadCache.keys().next().value;
        if (!oldestKey) break;
        prismaReadCache.delete(oldestKey);
    }
};

const invalidatePrismaReadCache = (model?: string) => {
    if (!model) {
        prismaReadCache.clear();
        return;
    }

    for (const [key, entry] of prismaReadCache) {
        if (entry.model === model) {
            prismaReadCache.delete(key);
        }
    }
};

const cachedPrismaRead = (
    model: string,
    operation: string,
    args: unknown,
    query: () => Promise<unknown>
) => {
    const now = Date.now();
    pruneExpiredPrismaReadCache(now);

    const key = createReadCacheKey(model, operation, args);
    const existing = prismaReadCache.get(key);
    if (existing && existing.expiresAt > now) {
        return existing.value;
    }

    const value = query().catch((error) => {
        prismaReadCache.delete(key);
        throw error;
    });
    prismaReadCache.set(key, {
        expiresAt: now + PRISMA_READ_CACHE_TTL_MS,
        model,
        value,
    });
    trimPrismaReadCache();
    return value;
};

export const getPrismaReadCacheStats = () => {
    pruneExpiredPrismaReadCache();
    return {
        enabled: PRISMA_READ_CACHE_ENABLED,
        ttlMs: PRISMA_READ_CACHE_TTL_MS,
        maxEntries: PRISMA_READ_CACHE_MAX_ENTRIES,
        entries: prismaReadCache.size,
        models:
            PRISMA_READ_CACHE_MODELS.size > 0
                ? Array.from(PRISMA_READ_CACHE_MODELS)
                : "all",
        disabledModels: Array.from(PRISMA_READ_CACHE_DISABLED_MODELS),
    };
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === "object" ? (value as Record<string, unknown>) : null;

const readString = (value: unknown) =>
    typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";

export const getPrismaErrorCode = (error: unknown) => {
    const record = asRecord(error);
    const code = record?.code;
    return typeof code === "string" ? code : "";
};

export const getPrismaErrorMessage = (error: unknown) => {
    const record = asRecord(error);
    const meta = asRecord(record?.meta);
    const metaMessage = readString(meta?.message);
    if (metaMessage) return metaMessage;

    if (error instanceof Error) {
        const message = readString(error.message);
        if (message) return message;
    }

    return readString(error);
};

export const isPrismaConnectivityError = (error: unknown) => {
    const code = getPrismaErrorCode(error);
    if (PRISMA_CONNECTIVITY_ERROR_CODES.has(code)) return true;

    const message = getPrismaErrorMessage(error).toLowerCase();
    if (!message) return false;

    return PRISMA_CONNECTIVITY_MARKERS.some((marker) => message.includes(marker));
};

export const logPrismaError = (
    context: string,
    error: unknown,
    options?: {
        type?: LogType;
        throttleMs?: number;
    }
) => {
    if (!isPrismaConnectivityError(error)) {
        console.error(`${context}:`, error);
        return;
    }

    const type = options?.type ?? "error";
    const throttleMs = options?.throttleMs ?? 30_000;
    const code = getPrismaErrorCode(error);
    const message = getPrismaErrorMessage(error) || "Database connectivity failure.";
    const summary = `${code ? `${code} ` : ""}${message}`;
    const throttleKey = `${type}:${context}:${summary}`;
    const now = Date.now();
    const lastLoggedAt = prismaErrorThrottle.get(throttleKey) ?? 0;

    if (now - lastLoggedAt < throttleMs) {
        return;
    }

    prismaErrorThrottle.set(throttleKey, now);
    logMessage(`${context}: ${summary}`, type);
};

// Create Random ID
export const generateId = customAlphabet("1234567890", 18);

const basePrisma = new PrismaClient();

const fallbackDatabase = new FallbackDatabase({
    primary: basePrisma,
    isConnectivityError: isPrismaConnectivityError,
    logPrismaError,
});

const extendedPrisma = basePrisma.$extends({
    query: {
        $allModels: {
            async $allOperations({
                model,
                operation,
                args,
                query,
            }: {
                model?: string;
                operation: string;
                args: unknown;
                query: (args: unknown) => Promise<unknown>;
            }) {
                const delegateModel = normalizeModelName(model);

                const execute = () =>
                    fallbackDatabase.intercept({
                        model,
                        operation,
                        args,
                        query,
                    });

                if (delegateModel && PRISMA_WRITE_OPERATIONS.has(operation)) {
                    // Invalidate BOTH sides of the write. Before: readers stop
                    // serving the old value while the write is in flight.
                    // After: a reader that raced the write and re-cached the
                    // pre-write state is flushed the moment the write commits.
                    // With only the before-invalidation, a GET landing during
                    // the write pinned the stale list for a full TTL, which is
                    // how a just-posted comment "disappeared" from the refresh
                    // that followed its own creation.
                    invalidatePrismaReadCache(delegateModel);
                    return execute().finally(() => {
                        invalidatePrismaReadCache(delegateModel);
                    });
                }

                if (
                    delegateModel &&
                    PRISMA_READ_CACHE_OPERATIONS.has(operation) &&
                    !prismaContext.getStore()?.inTransaction &&
                    isModelCacheable(delegateModel)
                ) {
                    return cachedPrismaRead(delegateModel, operation, args, execute);
                }

                return execute();
            },
        },
    },
});

const runWithoutPrismaReadCache = <T>(task: () => Promise<T>) =>
    prismaContext.run({ inTransaction: true }, task);

fallbackDatabase.start();

const prismaProxy = new Proxy(extendedPrisma as any, {
    get(target, property, receiver) {
        if (property === "$runCommandRaw") {
            return async (command: unknown): Promise<unknown> => {
                invalidatePrismaReadCache();
                return fallbackDatabase.runCommandRaw(command, (input) =>
                    target.$runCommandRaw(input)
                );
            };
        }

        if (property === "$transaction") {
            return async (
                input: unknown,
                options?: unknown
            ): Promise<unknown> => {
                if (typeof input === "function") {
                    const result = await runWithoutPrismaReadCache(() =>
                        fallbackDatabase.runTransaction(
                            input as (tx: any) => Promise<unknown>,
                            (callback) =>
                                (target.$transaction as (fn: (tx: any) => Promise<unknown>, opts?: unknown) => Promise<unknown>)(
                                    callback,
                                    options
                                )
                        )
                    );
                    invalidatePrismaReadCache();
                    return result;
                }

                if (Array.isArray(input)) {
                    const result = await runWithoutPrismaReadCache(() =>
                        fallbackDatabase.runTransactionArray(
                            input,
                            (items) =>
                                (target.$transaction as (items: unknown[], opts?: unknown) => Promise<unknown>)(
                                    items,
                                    options
                                )
                        )
                    );
                    invalidatePrismaReadCache();
                    return result;
                }

                return Reflect.get(target, property, receiver);
            };
        }

        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
    },
});

export const Prisma = prismaProxy as typeof extendedPrisma;
export const VindbDatabase = fallbackDatabase;
