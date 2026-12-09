/**
 * Per-guild automod configuration, cached for the message hot path.
 *
 * `GuildService` owns the column, the defaults and the normalizer; this module
 * exists only so the engine can ask "what is this guild's config?" on every
 * message without paying for a guild-cache lookup each time, and so a config
 * write can invalidate the compiled lexicon in the same breath.
 *
 * Nothing here throws. A config read that fails must degrade to
 * `defaultAutomodConfig` (mode `off`), an automod that silently does nothing is
 * recoverable, an automod that throws on the message create path is not.
 */

import {
    defaultAutomodConfig,
    getGuildAutomodConfig,
    normalizeAutomodConfig,
    setGuildAutomodConfig,
} from "@/services/GuildService";
import { invalidateGuildLexicon } from "./lexicon";
import type { GuildAutomodConfig } from "./types";

/**
 * Short on purpose. A staff member toggling the guild out of shadow mode should
 * see it take effect within a minute, and the underlying guild cache is already
 * refreshed synchronously by the setter, this TTL only bounds the staleness of
 * edits made by another process (web tier, second shard).
 */
const CONFIG_TTL_MS = 60_000;

/**
 * Failures are cached too, but briefly: without this, a datastore outage would
 * mean one failed read per message per guild, which turns a degraded datastore
 * into a hammered one.
 */
const FAILURE_TTL_MS = 5_000;

type CacheEntry = {
    config: GuildAutomodConfig;
    expiresAt: number;
};

const cache = new Map<string, CacheEntry>();
/** In-flight reads, so a burst of messages in one guild triggers one load. */
const inflight = new Map<string, Promise<GuildAutomodConfig>>();

/** Fresh deep copy, `defaultAutomodConfig` is a shared singleton and callers
 *  (and the merge below) treat what they receive as their own. */
const freshDefault = (): GuildAutomodConfig =>
    normalizeAutomodConfig(defaultAutomodConfig);

const store = (guildId: string, config: GuildAutomodConfig, ttlMs: number) => {
    cache.set(guildId, { config, expiresAt: Date.now() + ttlMs });
    return config;
};

const loadConfig = async (guildId: string): Promise<GuildAutomodConfig> => {
    try {
        const config = await getGuildAutomodConfig(guildId);
        return store(guildId, config, CONFIG_TTL_MS);
    } catch (error) {
        console.error(
            `[automod] failed to load config for guild ${guildId}:`,
            error,
        );
        return store(guildId, freshDefault(), FAILURE_TTL_MS);
    }
};

export const getAutomodConfig = async (
    guildId: string,
): Promise<GuildAutomodConfig> => {
    if (!guildId) return freshDefault();

    const cached = cache.get(guildId);
    if (cached && cached.expiresAt > Date.now()) return cached.config;

    const pending = inflight.get(guildId);
    if (pending) return pending;

    const promise = loadConfig(guildId).finally(() => {
        inflight.delete(guildId);
    });
    inflight.set(guildId, promise);
    return promise;
};

/** Synchronous peek for surfaces that cannot await (rendering a status pill
 *  mid-render). Returns null rather than a default, so the caller can tell
 *  "not loaded" apart from "off". */
export const peekAutomodConfig = (
    guildId: string,
): GuildAutomodConfig | null => {
    const cached = cache.get(guildId);
    if (!cached || cached.expiresAt <= Date.now()) return null;
    return cached.config;
};

/**
 * Merge a partial config over the current one and persist it.
 *
 * The merge is one level deep for the nested groups (`ai`, `notify`, `limits`,
 * `linkPolicy`) and per-category for `categories`, so a dashboard can PATCH one
 * threshold without resending the whole document. Arrays are replaced wholesale
 *, a partial array merge has no sane semantics for "remove an exempt role".
 */
export const saveAutomodConfig = async (
    guildId: string,
    patch: Partial<GuildAutomodConfig>,
    updatedBy?: string | null,
): Promise<GuildAutomodConfig> => {
    const current = await getAutomodConfig(guildId);

    const categories = { ...current.categories };
    if (patch.categories && typeof patch.categories === "object") {
        for (const [category, settings] of Object.entries(patch.categories)) {
            if (!settings || typeof settings !== "object") continue;
            const key = category as keyof typeof categories;
            categories[key] = { ...categories[key], ...settings };
        }
    }

    const merged = normalizeAutomodConfig({
        ...current,
        ...patch,
        categories,
        linkPolicy: { ...current.linkPolicy, ...(patch.linkPolicy ?? {}) },
        ai: { ...current.ai, ...(patch.ai ?? {}) },
        notify: { ...current.notify, ...(patch.notify ?? {}) },
        limits: { ...current.limits, ...(patch.limits ?? {}) },
    });

    try {
        const saved = await setGuildAutomodConfig(guildId, merged, updatedBy);
        // The lexicon cache keys off extraTerms/allowTerms; dropping it here
        // means the next message compiles the guild's terms fresh instead of
        // matching against the pre-edit list.
        invalidateGuildLexicon(guildId);
        return store(guildId, saved, CONFIG_TTL_MS);
    } catch (error) {
        console.error(
            `[automod] failed to save config for guild ${guildId}:`,
            error,
        );
        // Return what is actually in effect, not the merge we failed to write,
        // handing back `merged` would let the caller report a successful save.
        return current;
    }
};

export const invalidateAutomodConfig = (guildId?: string) => {
    if (guildId) {
        cache.delete(guildId);
        inflight.delete(guildId);
        return;
    }
    cache.clear();
    inflight.clear();
};
