type UserInfo = Awaited<ReturnType<typeof import("noblox.js")["getUserInfo"]>>;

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
        let numberRobloxId = Number(robloxId);

        const { default: noblox } = await import("noblox.js");
        const { getUserInfo } = noblox;
        const userData = await getUserInfo(numberRobloxId);
        return userData;
    } catch (e) {
        if (errorEnabled) {
            console.error("Failed to fetch Roblox Profile: ", e);
        }

        return null;
    }
};
