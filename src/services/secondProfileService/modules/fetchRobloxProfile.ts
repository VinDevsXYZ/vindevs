import cache from "node-cache";
type UserInfo = Awaited<ReturnType<typeof import("noblox.js")["getUserInfo"]>>;

/* Node Cache */
const dataCache = new cache({
    stdTTL: 300,
});

/**
 * Will fetch Roblox profile data from the Roblox API.
 * @param {string} robloxId The Roblox ID of the profile to fetch.
 * @returns The Noblox UserInfo object or null.
 */
export const fetchRobloxProfile = async (
    robloxId: string | number,
    errorEnabled?: boolean
): Promise<UserInfo | null> => {
    try {
        // Number ID
        const numId = Number(robloxId);

        // Cache Check
        const cacheData = dataCache.get(numId);
        if (cacheData) {
            return cacheData as UserInfo;
        }

        // Fetch & Cache
        const { default: noblox } = await import("noblox.js");
        const { getUserInfo } = noblox;
        const userData = await getUserInfo(numId);
        dataCache.set(numId, userData);

        // Return Data
        return userData;
    } catch (e) {
        if (errorEnabled) {
            console.error("Failed to fetch Roblox Profile: ", e);
        }

        return null;
    }
};
