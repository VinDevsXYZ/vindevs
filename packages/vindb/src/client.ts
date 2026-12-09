import type { VindbOperation } from "./index.ts";

export type VindbFetch = typeof fetch;

export type VindbClientOptions = {
    baseUrl: string;
    fetchImpl?: VindbFetch;
    headers?: Record<string, string>;
};

type RequestInitWithJson = {
    method?: string;
    body?: unknown;
};

type QueryOptions = {
    preferPrimary?: boolean;
};

const DEFAULT_HEADERS = {
    "Content-Type": "application/json",
};

const normalizeBaseUrl = (value: string) => value.replace(/\/+$/, "");

const asRecord = (value: unknown) =>
    value && typeof value === "object" ? (value as Record<string, unknown>) : null;

const ensureFetch = (fetchImpl?: VindbFetch) => {
    if (fetchImpl) return fetchImpl;
    if (typeof fetch === "function") return fetch;
    throw new Error("No fetch implementation available for VinDB client.");
};

export class VindbHttpClient {
    private readonly baseUrl: string;
    private readonly fetchImpl: VindbFetch;
    private readonly headers: Record<string, string>;

    constructor(options: VindbClientOptions) {
        this.baseUrl = normalizeBaseUrl(options.baseUrl);
        this.fetchImpl = ensureFetch(options.fetchImpl);
        this.headers = {
            ...DEFAULT_HEADERS,
            ...(options.headers ?? {}),
        };
    }

    public status() {
        return this.request("/api/special-access/vindb/status");
    }

    public models() {
        return this.request("/api/special-access/vindb/models");
    }

    public collection(model: string) {
        return {
            findOne: (where: unknown, options?: QueryOptions) =>
                this.findOne(model, where, options),
            findMany: (args?: unknown, options?: QueryOptions) =>
                this.findMany(model, args, options),
            count: (where?: unknown, options?: QueryOptions) =>
                this.count(model, where, options),
            aggregate: (args?: unknown, options?: QueryOptions) =>
                this.aggregate(model, args, options),
            insertOne: (data: unknown, options?: QueryOptions) =>
                this.insertOne(model, data, options),
            insertMany: (data: unknown[], options?: QueryOptions) =>
                this.insertMany(model, data, options),
            updateOne: (where: unknown, data: unknown, options?: QueryOptions) =>
                this.updateOne(model, where, data, options),
            updateMany: (where: unknown, data: unknown, options?: QueryOptions) =>
                this.updateMany(model, where, data, options),
            upsertOne: (
                where: unknown,
                create: unknown,
                update: unknown,
                options?: QueryOptions
            ) => this.upsertOne(model, where, create, update, options),
            deleteOne: (where: unknown, options?: QueryOptions) =>
                this.deleteOne(model, where, options),
            deleteMany: (where: unknown, options?: QueryOptions) =>
                this.deleteMany(model, where, options),
        };
    }

    public query(
        model: string,
        operation: VindbOperation,
        args?: unknown,
        options?: QueryOptions
    ) {
        return this.request("/api/special-access/vindb/query", {
            method: "POST",
            body: {
                model,
                operation,
                args: args ?? {},
                preferPrimary: options?.preferPrimary ?? false,
            },
        });
    }

    public findOne(model: string, where: unknown, options?: QueryOptions) {
        return this.query(model, "findFirst", { where }, options);
    }

    public findMany(model: string, args?: unknown, options?: QueryOptions) {
        return this.query(model, "findMany", args ?? {}, options);
    }

    public count(model: string, where?: unknown, options?: QueryOptions) {
        return this.query(model, "count", where ? { where } : {}, options);
    }

    public aggregate(model: string, args?: unknown, options?: QueryOptions) {
        return this.query(model, "aggregate", args ?? {}, options);
    }

    public insertOne(model: string, data: unknown, options?: QueryOptions) {
        return this.query(model, "create", { data }, options);
    }

    public insertMany(model: string, data: unknown[], options?: QueryOptions) {
        return this.query(model, "createMany", { data }, options);
    }

    public updateOne(
        model: string,
        where: unknown,
        data: unknown,
        options?: QueryOptions
    ) {
        return this.query(model, "update", { where, data }, options);
    }

    public updateMany(
        model: string,
        where: unknown,
        data: unknown,
        options?: QueryOptions
    ) {
        return this.query(model, "updateMany", { where, data }, options);
    }

    public upsertOne(
        model: string,
        where: unknown,
        create: unknown,
        update: unknown,
        options?: QueryOptions
    ) {
        return this.query(model, "upsert", { where, create, update }, options);
    }

    public deleteOne(model: string, where: unknown, options?: QueryOptions) {
        return this.query(model, "delete", { where }, options);
    }

    public deleteMany(model: string, where: unknown, options?: QueryOptions) {
        return this.query(model, "deleteMany", { where }, options);
    }

    public createSnapshot(snapshotKey?: string) {
        return this.request("/api/special-access/vindb/admin/snapshot", {
            method: "POST",
            body: snapshotKey ? { snapshotKey } : {},
        });
    }

    public syncFromPrimary() {
        return this.request("/api/special-access/vindb/admin/sync", {
            method: "POST",
            body: {},
        });
    }

    public replayJournal() {
        return this.request("/api/special-access/vindb/admin/replay", {
            method: "POST",
            body: {},
        });
    }

    private async request(path: string, init?: RequestInitWithJson) {
        const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
            method: init?.method ?? "GET",
            headers: this.headers,
            body:
                init?.body === undefined
                    ? undefined
                    : JSON.stringify(init.body),
        });

        const payload = await response.json().catch(() => null);
        if (!response.ok) {
            const errorMessage =
                asRecord(payload)?.error && typeof asRecord(payload)?.error === "string"
                    ? String(asRecord(payload)?.error)
                    : `VinDB request failed with status ${response.status}.`;
            throw new Error(errorMessage);
        }

        return payload;
    }
}

export const createVindbHttpClient = (options: VindbClientOptions) =>
    new VindbHttpClient(options);
