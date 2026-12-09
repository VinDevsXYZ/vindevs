import { randomUUID } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import {
    isMissingJsonFileError,
    writeJsonFileAtomic,
} from "@/utils/jsonPersistence";

const STORE_PATH = path.join(process.cwd(), "data", "guild-registry-state.json");
const PREVIEW_TTL_MS = 15 * 60 * 1000;

export type RemovedGuildRecord = {
    guildId: string;
    removedAt: string;
    removedBy: string;
};

type GuildRegistryState = {
    removedGuilds: RemovedGuildRecord[];
};

type GuildRegistrationPreviewSession = {
    token: string;
    guildId: string;
    requestedBy: string;
    slug: string | null;
    createdAt: string;
};

let storeCache: GuildRegistryState | null = null;
let storeHealthy = true;
let persistQueue: Promise<void> = Promise.resolve();
const previewSessions = new Map<string, GuildRegistrationPreviewSession>();

const ensureStorage = async () => {
    await fs.mkdir(path.dirname(STORE_PATH), { recursive: true }).catch(() => undefined);
};

const normalizeStore = (value: unknown): GuildRegistryState => {
    if (!value || typeof value !== "object") {
        return { removedGuilds: [] };
    }

    const removedGuilds = Array.isArray((value as GuildRegistryState).removedGuilds)
        ? (value as GuildRegistryState).removedGuilds.filter(
              (entry): entry is RemovedGuildRecord =>
                  Boolean(entry) &&
                  typeof entry.guildId === "string" &&
                  typeof entry.removedAt === "string" &&
                  typeof entry.removedBy === "string"
          )
        : [];

    return { removedGuilds };
};

const loadStore = async () => {
    if (storeCache) return storeCache;
    await ensureStorage();
    try {
        const raw = await fs.readFile(STORE_PATH, "utf-8");
        storeCache = normalizeStore(JSON.parse(raw));
        storeHealthy = true;
    } catch (error) {
        if (!isMissingJsonFileError(error)) {
            storeHealthy = false;
            console.error(
                "Failed to load guild registry store; refusing to overwrite existing disk data.",
                error
            );
            storeCache = storeCache ?? { removedGuilds: [] };
            return storeCache;
        }
        storeHealthy = true;
        storeCache = { removedGuilds: [] };
    }
    return storeCache;
};

const persistStore = async () => {
    const snapshot = storeCache ?? { removedGuilds: [] };
    if (!storeHealthy) {
        throw new Error(
            "Guild registry storage is unhealthy; refusing to overwrite disk data."
        );
    }
    persistQueue = persistQueue
        .catch(() => undefined)
        .then(async () => {
            await ensureStorage();
            await writeJsonFileAtomic(STORE_PATH, snapshot);
        });
    return persistQueue;
};

const prunePreviewSessions = () => {
    const now = Date.now();
    for (const [token, session] of previewSessions.entries()) {
        const createdAt = new Date(session.createdAt).getTime();
        if (!Number.isFinite(createdAt) || now - createdAt > PREVIEW_TTL_MS) {
            previewSessions.delete(token);
        }
    }
};

export const listRemovedGuildIds = async () => {
    const store = await loadStore();
    return store.removedGuilds.map((entry) => entry.guildId);
};

export const isGuildRemoved = async (guildId: string) => {
    const removedGuildIds = await listRemovedGuildIds();
    return removedGuildIds.includes(guildId);
};

export const markGuildRemoved = async (guildId: string, removedBy: string) => {
    const store = await loadStore();
    store.removedGuilds = [
        ...store.removedGuilds.filter((entry) => entry.guildId !== guildId),
        {
            guildId,
            removedAt: new Date().toISOString(),
            removedBy,
        },
    ];
    await persistStore();
};

export const restoreRemovedGuild = async (guildId: string) => {
    const store = await loadStore();
    const next = store.removedGuilds.filter((entry) => entry.guildId !== guildId);
    if (next.length === store.removedGuilds.length) return;
    store.removedGuilds = next;
    await persistStore();
};

export const createGuildRegistrationPreviewSession = (input: {
    guildId: string;
    requestedBy: string;
    slug?: string | null;
}) => {
    prunePreviewSessions();
    const token = randomUUID();
    previewSessions.set(token, {
        token,
        guildId: input.guildId,
        requestedBy: input.requestedBy,
        slug: input.slug?.trim() || null,
        createdAt: new Date().toISOString(),
    });
    return token;
};

export const consumeGuildRegistrationPreviewSession = (input: {
    token: string;
    requestedBy: string;
}) => {
    prunePreviewSessions();
    const session = previewSessions.get(input.token);
    if (!session) return null;
    if (session.requestedBy !== input.requestedBy) return null;
    previewSessions.delete(input.token);
    return session;
};
