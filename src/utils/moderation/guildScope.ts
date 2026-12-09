import Configuration from "@/Configuration";
import { getGuildById } from "@/services/GuildService";
import { Prisma } from "@/utils/prisma";

/**
 * Cross-guild ("unified") moderation model.
 *
 * VinDevs is a unifier: a user's infractions form ONE banner across every guild
 * that installs the bot, rather than being siloed per server. Participation is a
 * per-guild permission scope (`infractionScope`), set only by the guild owner or
 * a superuser:
 *   - "full"     → infractions.global + infractions.local. Sees the whole network;
 *                  published banlogs auto-apply. (default)
 *   - "approval" → local + gated global. Sees the network, but an incoming banlog
 *                  needs the guild's team leader to accept before it applies
 *                  (semi-automatic, handled by the banlog federation).
 *   - "local"    → infractions.local only. Sees and shares nothing cross-guild.
 *
 * The ACTUAL Discord ban/mute enforcement stays guild-local (a ban in guild A only
 * bans in A); it is only the infraction RECORD/VIEW that unifies. Enforcement
 * checks use the guild-scoped helpers (recordVisibleInGuild / filterRecordsByGuild)
 * below; unified views use buildInfractionVisibility.
 *
 * Separate from the platform security global-ban system (SecurityService/globalBans),
 * which is deliberately network-wide.
 */

export type InfractionScope = "full" | "approval" | "local";

export const INFRACTION_SCOPES: InfractionScope[] = ["full", "approval", "local"];

export const normalizeInfractionScope = (
    value: unknown
): InfractionScope => {
    const v = typeof value === "string" ? value.toLowerCase().trim() : "";
    return (INFRACTION_SCOPES as string[]).includes(v)
        ? (v as InfractionScope)
        : "full";
};

const PRODUCTION_GUILD_IDS = new Set<string>(
    [Configuration.discordApp?.servers?.main].filter(
        (value): value is string =>
            typeof value === "string" && value.trim().length > 0
    )
);

export const isProductionGuild = (
    guildId: string | null | undefined
): boolean => Boolean(guildId && PRODUCTION_GUILD_IDS.has(guildId));

/** Resolve a guild's cross-guild infraction participation scope. */
export const getGuildInfractionScope = async (
    guildId: string | null | undefined
): Promise<InfractionScope> => {
    if (!guildId) return "full";
    const guild = await getGuildById(guildId).catch(() => null);
    return normalizeInfractionScope(
        (guild as { infractionScope?: unknown } | null)?.infractionScope
    );
};

// Small cache of the set of guilds that fully opted out ("local"); their records
// are private and must never appear in another guild's unified banner.
let localGuildCache: { ids: Set<string>; expiresAt: number } | null = null;
const LOCAL_GUILD_TTL_MS = 60_000;

const getLocalOnlyGuildIds = async (nowMs: number): Promise<Set<string>> => {
    if (localGuildCache && localGuildCache.expiresAt > nowMs) {
        return localGuildCache.ids;
    }
    const ids = new Set<string>();
    try {
        // Filter in memory (not a where-clause) so rows lacking the field, which
        // default to "full", are handled correctly under the datastore's
        // missing-field semantics.
        const guilds = await Prisma.guild.findMany({
            select: { id: true, infractionScope: true },
        });
        for (const guild of guilds) {
            if (normalizeInfractionScope(guild.infractionScope) === "local") {
                ids.add(guild.id);
            }
        }
    } catch (error) {
        console.error("Failed to load opted-out guild list:", error);
    }
    localGuildCache = { ids, expiresAt: nowMs + LOCAL_GUILD_TTL_MS };
    return ids;
};

export const invalidateInfractionScopeCache = () => {
    localGuildCache = null;
};

/**
 * Build a predicate deciding whether an infraction/note/action record that
 * originated in `recordGuildId` is visible inside `contextGuildId`, honouring the
 * unified model + per-guild scope.
 *
 *  - context "local"        → only its own records.
 *  - context "full"/"approval" → the whole network EXCEPT records that originated
 *    in a fully-opted-out ("local") guild (those stay private), plus legacy
 *    (null-guild) records and its own.
 *
 * Accepts a timestamp so callers in a Date.now()-free context can pass one; falls
 * back to Date.now() otherwise.
 */
export const buildInfractionVisibility = async (
    contextGuildId: string | null | undefined,
    nowMs: number = Date.now()
): Promise<(recordGuildId: string | null | undefined) => boolean> => {
    const scope = await getGuildInfractionScope(contextGuildId);

    if (scope === "local") {
        return (recordGuildId) =>
            Boolean(recordGuildId) && recordGuildId === contextGuildId;
    }

    const localGuildIds = await getLocalOnlyGuildIds(nowMs);
    return (recordGuildId) => {
        if (!recordGuildId) return true; // legacy / unattributed
        if (recordGuildId === contextGuildId) return true; // always your own
        return !localGuildIds.has(recordGuildId); // hide opted-out guilds' records
    };
};

/** Async convenience: filter a list of records to what is visible in the context guild. */
export const filterRecordsByInfractionScope = async <
    T extends { guildId?: string | null }
>(
    records: T[],
    contextGuildId: string | null | undefined,
    nowMs: number = Date.now()
): Promise<T[]> => {
    const visible = await buildInfractionVisibility(contextGuildId, nowMs);
    return records.filter((record) => visible(record.guildId ?? null));
};

// ---------------------------------------------------------------------------
// Guild-LOCAL enforcement helpers (kept for /ban, /mute, /unban, /unmute checks).
// A Discord ban/mute is guild-local, so the "is this user already banned/muted
// HERE" checks must stay scoped to the acting guild even though the record is
// globally visible. Legacy null-guild rows remain actionable in production guilds.
// ---------------------------------------------------------------------------

export const recordVisibleInGuild = (
    recordGuildId: string | null | undefined,
    contextGuildId: string | null | undefined
): boolean => {
    if (recordGuildId && contextGuildId && recordGuildId === contextGuildId) {
        return true;
    }
    if (!recordGuildId) {
        return isProductionGuild(contextGuildId);
    }
    return false;
};

export const filterRecordsByGuild = <T extends { guildId?: string | null }>(
    records: T[],
    contextGuildId: string | null | undefined
): T[] =>
    records.filter((record) =>
        recordVisibleInGuild(record.guildId ?? null, contextGuildId)
    );
