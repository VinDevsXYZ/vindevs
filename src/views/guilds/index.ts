// View model for /guilds — the guild directory.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// Each card's member count has three possible sources and they are tried in
// order of freshness: Discord's live approximate count, then its cached member
// count, then the stored snapshot. A guild Discord cannot be reached for keeps
// the snapshot rather than showing nothing, and a guild with neither shows no
// count at all — `null` means "not known", which the page says differently
// from zero.
//
// `container.client` is optional on purpose: the web process boots without the
// Discord gateway in local testing and on a web-only deploy, and the directory
// must still render from the database.

import { container } from "@sapphire/framework";
import { getAllGuilds } from "@/services/GuildService";
import { loadGuildProfile } from "@/services/GuildProfileService";
import {
    buildGuildInitials,
    resolveGuildMemberCount,
} from "@/utils/guildPresentation";
import type { ViewLoader, ViewResult } from "../_types";

export type GuildDirectoryCard = {
    id: string;
    name: string;
    initials: string;
    /** The guild's own one-line pitch, when it has written one. */
    blurb: string;
    /** null when neither Discord nor the snapshot could supply one. */
    memberCount: number | null;
    iconUrl: string | null;
    bannerUrl: string | null;
};

export type GuildDirectoryData = {
    guilds: GuildDirectoryCard[];
};

export const load: ViewLoader<GuildDirectoryData> = async (
    ctx,
): Promise<ViewResult<GuildDirectoryData>> => {
    const guilds = await getAllGuilds();
    const client = container.client;

    const cards = await Promise.all(
        guilds.map(async (guild): Promise<GuildDirectoryCard> => {
            const profile = await loadGuildProfile(guild.id);
            let memberCount = resolveGuildMemberCount(
                guild.memberSnapshots?.length,
            );
            let iconUrl: string | null = null;
            let bannerUrl: string | null = null;

            try {
                const discordGuild =
                    (await client?.guilds
                        ?.fetch({ guild: guild.id, withCounts: true })
                        .catch(() => null)) ??
                    client?.guilds?.cache?.get(guild.id) ??
                    null;

                if (discordGuild) {
                    memberCount = resolveGuildMemberCount(
                        discordGuild.approximateMemberCount ??
                            discordGuild.memberCount ??
                            discordGuild.members?.cache?.size ??
                            null,
                        memberCount,
                    );
                    iconUrl = discordGuild.iconURL({ size: 128 }) ?? null;
                    bannerUrl =
                        discordGuild.bannerURL({ size: 1024 }) ??
                        discordGuild.splashURL({ size: 1024 }) ??
                        null;
                }
            } catch {
                // A Discord outage degrades the card, never the directory.
            }

            return {
                id: guild.id,
                name: guild.name,
                initials: buildGuildInitials(guild.name),
                blurb: profile.heroBlurb?.trim() ?? "",
                memberCount,
                iconUrl,
                bannerUrl,
            };
        }),
    );

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Guilds",
                navActive: "/guilds",
                bodyClassName: "guilds-directory-page",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
            data: { guilds: cards },
        },
    };
};

export default load;
