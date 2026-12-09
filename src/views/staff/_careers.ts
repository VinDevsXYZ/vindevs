import { fetchServerDirectory } from "@/services/ServerDirectoryService";
import type { ViewContext } from "../_types";

export const readCareersServers = async (
    ctx: ViewContext,
    preferredGuildIds: readonly string[] = [],
) => {
    const servers = await fetchServerDirectory();
    const requestedGuild =
        typeof ctx.query.guild === "string"
            ? ctx.query.guild.toLowerCase()
            : "";
    const memberIds = new Set(ctx.session?.guilds?.map(({ id }) => id));
    const guilds = servers.map(({ id, name, slug, isMainServer }) => ({
        id,
        name,
        slug,
        isMainServer,
        isMember: memberIds.has(id),
    }));
    const memberGuilds = guilds.filter(({ isMember }) => isMember);
    const currentGuild =
        (requestedGuild &&
            guilds.find(
                ({ id, slug }) =>
                    id.toLowerCase() === requestedGuild ||
                    slug.toLowerCase() === requestedGuild,
            )) ||
        guilds.find(({ id }) => preferredGuildIds.includes(id)) ||
        memberGuilds[0] ||
        guilds.find(({ isMainServer }) => isMainServer) ||
        guilds[0] ||
        null;
    return { guilds, memberGuilds, currentGuild };
};
