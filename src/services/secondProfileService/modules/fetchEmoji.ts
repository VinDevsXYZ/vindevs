/* Configs */
import config from "@/Configuration";

/* Dependencies */
import { container } from "@sapphire/framework";

/* Guild List */
const guildList = {
    Main: config.discordApp.servers.main,
};

/* Emoji List */
const emojiList: emojiListType = {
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
type emojiListType = {
    [name: string]: emojiObjectType;
};
type emojiObjectType = {
    name: string;
    guild: string;
};
