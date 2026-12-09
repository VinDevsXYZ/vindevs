type RobloxUserInfo = Awaited<
    ReturnType<(typeof import("noblox.js"))["getUserInfo"]>
>;

// Small TTL cache so repeated profile views don't re-hit the Roblox API.
const ROBLOX_USER_CACHE_TTL_MS = 5 * 60 * 1000;
const ROBLOX_USER_CACHE_MAX_ENTRIES = 500;
const robloxUserCache = new Map<
    string,
    { expiresAt: number; data: RobloxUserInfo }
>();

/**
 * Will fetch Roblox profile data from the Roblox API.
 * @param {string} roblox_id The Roblox ID of the profile to fetch.
 * @returns
 */
export const fetchRobloxUser = async (roblox_id: string | null | undefined) => {
    if (!roblox_id) return null;

    const cacheKey = String(roblox_id);
    const cached = robloxUserCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.data;
    }

    try {
        const { default: noblox } = await import("noblox.js");
        const { getUserInfo } = noblox;
        const userData = await getUserInfo(Number(roblox_id));
        if (robloxUserCache.size >= ROBLOX_USER_CACHE_MAX_ENTRIES) {
            // Drop the oldest entry (Map preserves insertion order).
            const oldestKey = robloxUserCache.keys().next().value;
            if (oldestKey !== undefined) robloxUserCache.delete(oldestKey);
        }
        robloxUserCache.set(cacheKey, {
            expiresAt: Date.now() + ROBLOX_USER_CACHE_TTL_MS,
            data: userData,
        });
        return userData;
    } catch (e) {
        console.error("Failed to fetch Roblox user: ", e);
        return null;
    }
};
