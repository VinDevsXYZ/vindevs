import { container } from "@sapphire/framework";
import { type User } from "discord.js";

/**
 * Fetch a Discord user.
 * @param {string} userId The Discord user's ID.
 * @returns
 */
export const fetchDiscordUser = async (
    userId: string
): Promise<User | undefined> => {
    try {
        const client = container.client;

        // Fetch User
        let cacheUser = client.users.cache.get(userId);
        if (!cacheUser) {
            const tempUser = await client.users.fetch(userId);
            if (tempUser) {
                cacheUser = tempUser;
            }
        }

        // Return User
        return cacheUser;
    } catch (e) {
        return undefined;
    }
};
