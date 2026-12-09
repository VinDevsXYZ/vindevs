/**
 * TTL'd "is this guild managed by us?" lookup.
 *
 * Several listeners each keep their own private `Set` of directory guild ids
 * that is populated once and never invalidated, so a guild onboarded mid-run
 * stays invisible to them until the process restarts. This helper is the
 * shared, expiring version; new code should use it rather than growing another
 * private cache.
 */

import { getAllGuilds, initializeServerDirectory } from "@/services/GuildService";

const TTL_MS = 5 * 60_000;

/**
 * How long a FAILED load is allowed to suppress the next attempt.
 *
 * Without this, a failed refresh leaves the cache stale-and-expired, so every
 * subsequent caller starts another full directory load, and this helper is on
 * the automod per-message path, so a datastore outage turns into one directory
 * reload per message against an already-failing datastore. Short enough that a
 * guild onboarded during a blip is still picked up within the minute; the same
 * trade-off AutomodService/domains.ts (FAILURE_BACKOFF_MS) and
 * AutomodService/config.ts (FAILURE_TTL_MS) already make.
 */
const FAILURE_BACKOFF_MS = 15_000;

let ids: Set<string> | null = null;
/** When the next load is allowed. Advanced on success AND on failure, the
 *  failure case is the whole point (see FAILURE_BACKOFF_MS). */
let nextLoadAt = 0;
let inflight: Promise<Set<string>> | null = null;

const load = async (): Promise<Set<string>> => {
    await initializeServerDirectory();
    const guilds = await getAllGuilds();
    return new Set(guilds.map((guild) => guild.id));
};

export const getManagedGuildIds = async (
    force = false,
): Promise<Set<string>> => {
    const now = Date.now();
    // The backoff applies whether or not a previous load ever succeeded: a cold
    // cache that just failed must not be retried on the very next message
    // either. Callers get an empty set for the backoff window, which reads as
    // "no guild is managed", the same thing the pre-backoff code returned on a
    // failed cold start, only without the retry storm.
    if (!force && now < nextLoadAt) return ids ?? new Set<string>();
    // Concurrent callers share one rebuild; a message burst must not fan out
    // into a burst of directory reads.
    if (!inflight) {
        inflight = load()
            .then((next) => {
                ids = next;
                nextLoadAt = Date.now() + TTL_MS;
                return next;
            })
            .catch((error) => {
                console.error("Failed to refresh guild directory cache:", error);
                nextLoadAt = Date.now() + FAILURE_BACKOFF_MS;
                // Serve the stale set rather than treating every guild as
                // unmanaged, which would silently disable guild-scoped features.
                return ids ?? new Set<string>();
            })
            .finally(() => {
                inflight = null;
            });
    }
    return inflight;
};

export const isManagedGuild = async (
    guildId: string | null | undefined,
): Promise<boolean> => {
    if (!guildId) return false;
    return (await getManagedGuildIds()).has(guildId);
};

export const invalidateGuildDirectoryCache = () => {
    ids = null;
    nextLoadAt = 0;
};
