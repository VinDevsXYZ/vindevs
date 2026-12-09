/* Configs */
import Configuration from "@/Configuration";

/* Dependencies */
import { container } from "@sapphire/framework";

/* Guild List */
export const guildList = {
    Main: Configuration.discordApp.servers.main,
};

/* Emoji List */
export const emojiList: emojiListType = {
    Roblox: {
        name: "roblox_logo",
        guild: guildList.Main,
    },
    Discord: {
        name: "discord_logo",
        guild: guildList.Main,
    },
    GreenDot: {
        name: "green_bullet",
        guild: guildList.Main,
    },
    ModeratorDot: {
        name: "mod_bullet",
        guild: guildList.Main,
    },
};

/* Fetch Emoji */
export const fetchEmoji = (name: keyof typeof emojiList) => {
    const emojiConfig = emojiList[name];
    const guild = container.client.guilds.cache.get(emojiConfig.guild);

    if (!guild) return null;

    const emoji = guild.emojis.cache.find((e) => e.name === emojiConfig.name);
    return emoji || null;
};

/* Type Definitions */
export type emojiListType = {
    [name: string]: emojiObjectType;
};
export type emojiObjectType = {
    name: string;
    guild: string;
};
