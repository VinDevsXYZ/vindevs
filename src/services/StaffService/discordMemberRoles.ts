import { fetchDiscordMember } from "@/services/secondProfileService";

const MEMBER_ROLE_CACHE_TTL_MS = 2 * 60 * 1000;
const MEMBER_FETCH_TIMEOUT_MS = 1800;

type CachedMemberRoles = {
    expiresAt: number;
    roleIds: string[] | null;
};

const memberRoleCache = new Map<string, CachedMemberRoles>();
const inFlightMemberRoleLoads = new Map<string, Promise<string[] | null>>();

const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number) =>
    await Promise.race<T | null>([
        promise,
        new Promise<null>((resolve) => {
            setTimeout(() => resolve(null), timeoutMs);
        }),
    ]);

const buildCacheKey = (userId: string, guildId: string) => `${guildId}:${userId}`;

const readCachedRoleIds = (cacheKey: string) => {
    const cached = memberRoleCache.get(cacheKey);
    if (!cached) return null;
    if (cached.expiresAt <= Date.now()) {
        memberRoleCache.delete(cacheKey);
        return null;
    }
    return cached.roleIds;
};

export const getDiscordMemberRoleIds = async (
    userId: string,
    guildId: string
) => {
    const cacheKey = buildCacheKey(userId, guildId);
    const cached = readCachedRoleIds(cacheKey);
    if (cached) {
        return new Set(cached);
    }
    if (cached === null && memberRoleCache.has(cacheKey)) {
        return null;
    }

    let pending = inFlightMemberRoleLoads.get(cacheKey);
    if (!pending) {
        pending = (async () => {
            const member = await withTimeout(
                fetchDiscordMember(userId, guildId),
                MEMBER_FETCH_TIMEOUT_MS
            );
            const roleIds = member ? member.roles.cache.map((role) => role.id) : null;
            memberRoleCache.set(cacheKey, {
                expiresAt: Date.now() + MEMBER_ROLE_CACHE_TTL_MS,
                roleIds,
            });
            return roleIds;
        })().finally(() => {
            inFlightMemberRoleLoads.delete(cacheKey);
        });

        inFlightMemberRoleLoads.set(cacheKey, pending);
    }

    const roleIds = await pending;
    return roleIds ? new Set(roleIds) : null;
};

export const getDiscordMemberHasRole = async (
    userId: string,
    guildId: string,
    roleId: string
) => {
    const roleIds = await getDiscordMemberRoleIds(userId, guildId);
    return roleIds?.has(roleId) === true;
};
