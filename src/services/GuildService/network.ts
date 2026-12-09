// One source of truth for "how big is the VinDevs network".
//
// The landing page and the guild directory were each counting members their
// own way, which is how the home page ended up printing a number that
// contradicted the directory it linked to. Both now read this.
//
// GENUINE DATA RULE: a guild whose member count cannot be resolved contributes
// nothing to the total and is reported in `unresolved`. The total is never
// padded with a guess, and a caller that cannot show an honest number is
// expected to show nothing rather than a zero.

import { container } from "@sapphire/framework";

import { getAllGuilds } from "@/services/GuildService";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import { resolveGuildMemberCount } from "@/utils/guildPresentation";

export type GuildNetworkSummary = {
    /** Visible, connected servers whose member count resolved. */
    servers: number;
    /** Sum of resolved member counts across those servers. */
    members: number;
    /** Visible servers whose member count could not be resolved. */
    unresolved: number;
};

export const EMPTY_GUILD_NETWORK_SUMMARY: GuildNetworkSummary = {
    servers: 0,
    members: 0,
    unresolved: 0,
};

/** Resolve one guild's member count, preferring Discord's own approximate
 *  count over the stored snapshot length. Never throws. */
const resolveMembersForGuild = async (guild: {
    id: string;
    memberSnapshots?: unknown[] | null;
}): Promise<number | null> => {
    let count = resolveGuildMemberCount(guild.memberSnapshots?.length);
    try {
        const client = container.client;
        const discordGuild =
            (await client?.guilds
                ?.fetch({ guild: guild.id, withCounts: true })
                .catch(() => null)) ??
            client?.guilds?.cache?.get(guild.id) ??
            null;
        if (discordGuild) {
            count = resolveGuildMemberCount(
                discordGuild.approximateMemberCount ??
                    discordGuild.memberCount ??
                    discordGuild.members?.cache?.size ??
                    null,
                count,
            );
        }
    } catch {
        // Discord unavailable: fall back to whatever the snapshot gave us.
    }
    return count;
};

/**
 * Total people across every connected server that is allowed to be shown.
 *
 * Hidden guilds are excluded: a private server's population is not public
 * proof, and including it would make the headline number impossible to
 * reconcile against the directory a visitor can actually open.
 */
export const summariseGuildNetwork =
    async (): Promise<GuildNetworkSummary> => {
        try {
            const guilds = await getAllGuilds();
            const visible = guilds.filter(
                (guild) => guild?.id && !isHiddenGuildId(guild.id),
            );

            const counts = await Promise.all(
                visible.map((guild) => resolveMembersForGuild(guild as never)),
            );

            let servers = 0;
            let members = 0;
            let unresolved = 0;
            for (const count of counts) {
                if (typeof count === "number" && count > 0) {
                    servers += 1;
                    members += count;
                } else {
                    unresolved += 1;
                }
            }

            return { servers, members, unresolved };
        } catch {
            return { ...EMPTY_GUILD_NETWORK_SUMMARY };
        }
    };
