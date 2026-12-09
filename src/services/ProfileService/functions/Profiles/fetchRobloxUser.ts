import { persistentCacheStore } from "@/services/CacheStore";

const ROBLOX_USER_CACHE_NAMESPACE = "roblox-users";
const ROBLOX_USER_CACHE_TTL_MS = 10 * 60 * 1000;
const ROBLOX_USER_CACHE_STALE_TTL_MS = 24 * 60 * 60 * 1000;

type RobloxUserProfile = {
    id?: number;
    name?: string;
    username?: string;
    displayName?: string;
    display_name?: string;
};

export const peekRobloxUser = async (roblox_id: string | null | undefined) => {
    if (!roblox_id) return null;

    return persistentCacheStore.get<RobloxUserProfile | null>(
        ROBLOX_USER_CACHE_NAMESPACE,
        String(roblox_id),
        {
            allowStale: true,
        }
    );
};

/**
 * Will fetch Roblox profile data from the Roblox API.
 * @param {string} roblox_id The Roblox ID of the profile to fetch.
 * @returns
 */
export const fetchRobloxUser = async (roblox_id: string | null | undefined) => {
    if (!roblox_id) return null;

    return persistentCacheStore.getOrLoad<RobloxUserProfile | null>(
        ROBLOX_USER_CACHE_NAMESPACE,
        String(roblox_id),
        async () => {
            try {
                const { default: noblox } = await import("noblox.js");
                const { getUserInfo } = noblox;
                return await getUserInfo(Number(roblox_id));
            } catch (error) {
                console.error("Failed to fetch Roblox user: ", error);
                return null;
            }
        },
        {
            ttlMs: ROBLOX_USER_CACHE_TTL_MS,
            staleTtlMs: ROBLOX_USER_CACHE_STALE_TTL_MS,
            tags: ["roblox-user", `roblox-user:${roblox_id}`],
            persistNull: true,
            useStaleIfLoaderReturnsNull: true,
        }
    );
};
