import { container } from "@sapphire/framework";
import { GuildMember } from "discord.js";

/**
 * Fetch a Discord member.
 * @param {string} userId The Discord user's ID.
 * @param {string} guildId The Discord guild's ID.
 * @returns
 */
export const fetchDiscordMember = async (
    userId: string,
    guildId: string
): Promise<GuildMember | undefined> => {
    try {
        const client = container.client;

        // Fetch Guild
        let cacheGuild = client.guilds.cache.get(guildId);
        if (!cacheGuild) {
            const tempGuild = await client.guilds.fetch(guildId);
            if (tempGuild) {
                cacheGuild = tempGuild;
            } else {
                throw new Error("Guild doesn't exist.");
            }
        }

        // Fetch Member
        let cacheMember = cacheGuild.members.cache.get(userId);
        if (!cacheMember) {
            const tempMember = await cacheGuild.members.fetch(userId);
            if (tempMember) {
                cacheMember = tempMember;
            }
        }

        // Return Member
        return cacheMember;
    } catch (e) {
        return undefined;
    }
};
