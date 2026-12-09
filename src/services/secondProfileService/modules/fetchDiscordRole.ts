import { container } from "@sapphire/framework";
import { Role } from "discord.js";

/**
 * Fetch a Discord role by ID.
 * @param {string} roleId The Discord role's ID.
 * @param {string} guildId The Discord guild's ID.
 * @returns
 */
export const fetchDiscordRolebyID = async (
    roleId: string,
    guildId: string
): Promise<Role | undefined> => {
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

        // Fetch Role
        let cacheRole = cacheGuild.roles.cache.get(roleId);
        if (!cacheRole) {
            const tempRole = await cacheGuild.roles.fetch(roleId);
            if (tempRole) {
                cacheRole = tempRole;
            }
        }

        // Return Role
        return cacheRole;
    } catch (e) {
        return undefined;
    }
};

/**
 * Fetch a Discord role by name.
 * @param {string} roleName The Discord role's name.
 * @param {string} guildId The Discord guild's ID.
 * @returns
 */
export const fetchDiscordRolebyName = async (
    roleName: string,
    guildId: string
): Promise<Role | undefined> => {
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

        // Fetch Role
        let cacheRole = cacheGuild.roles.cache.find((r) => r.name === roleName);
        if (!cacheRole) {
            const tempRoles = await cacheGuild.roles.fetch();
            const findRole = tempRoles.find((r) => r.name === roleName);

            if (findRole) {
                cacheRole = findRole;
            }
        }

        // Return Role
        return cacheRole;
    } catch (e) {
        return undefined;
    }
};
