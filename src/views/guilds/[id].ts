// View model for /guilds/:id — one guild's public profile.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// The join link has four sources, tried in order and stopping at the first that
// works: a link the guild published on its own profile, its Discord vanity URL,
// its widget's instant invite, and then nothing. A guild with no route in is
// shown without a join button rather than with a dead one.
//
// Member count follows the same shape as the directory — live count, cached
// count, stored snapshot — and `null` means "not known", which the page says
// differently from zero.
//
// Every Discord read is inside the try: the gateway is not running in local
// testing or on a web-only deploy, and the profile must still render from the
// database.

import { container } from "@sapphire/framework";
import { getGuildById } from "@/services/GuildService";
import { loadGuildProfile } from "@/services/GuildProfileService";
import {
    buildGuildInitials,
    findDiscordInviteUrl,
    resolveGuildMemberCount,
} from "@/utils/guildPresentation";
import type { ViewLoader, ViewResult } from "../_types";

export type GuildProfileData = {
    notFound: boolean;
    guild: Awaited<ReturnType<typeof getGuildById>> | null;
    profile: Awaited<ReturnType<typeof loadGuildProfile>> | null;
    /** The guild's own hero copy, falling back to its name. */
    title: string;
    blurb: string;
    initials: string;
    memberCount: number | null;
    iconUrl: string | null;
    bannerUrl: string | null;
    /** null when no route into the server could be found. */
    joinUrl: string | null;
    ownerTag: string;
};

export const load: ViewLoader<GuildProfileData> = async (
    ctx,
): Promise<ViewResult<GuildProfileData>> => {
    const guildId = String(ctx.params.id ?? "");
    const guild = await getGuildById(guildId);

    const shell = {
        navActive: "/guilds",
        bodyClassName: "guild-profile-page",
        sessionUser: ctx.sessionUser,
        showStaffNav: ctx.showStaffNav,
    };

    if (!guild) {
        return {
            kind: "view",
            status: 404,
            envelope: {
                shell: { ...shell, title: "Guild not found" },
                data: {
                    notFound: true,
                    guild: null,
                    profile: null,
                    title: "Guild not found",
                    blurb: "",
                    initials: "",
                    memberCount: null,
                    iconUrl: null,
                    bannerUrl: null,
                    joinUrl: null,
                    ownerTag: "Unknown owner",
                },
            },
        };
    }

    const profile = await loadGuildProfile(guild.id);
    const client = container.client;

    let memberCount = resolveGuildMemberCount(guild.memberSnapshots?.length);
    let ownerTag = "Unknown owner";
    let joinUrl = findDiscordInviteUrl(profile.links);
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
            iconUrl = discordGuild.iconURL({ size: 512 }) ?? null;
            bannerUrl =
                discordGuild.bannerURL({ size: 2048 }) ??
                discordGuild.splashURL({ size: 2048 }) ??
                null;

            if (!joinUrl && discordGuild.vanityURLCode) {
                joinUrl = `https://discord.gg/${discordGuild.vanityURLCode}`;
            }
            if (!joinUrl) {
                const widget = await discordGuild.fetchWidget().catch(() => null);
                if (widget?.instantInvite) joinUrl = widget.instantInvite;
            }

            try {
                const owner = await discordGuild.fetchOwner();
                ownerTag = owner.user.tag ?? owner.user.username;
            } catch {
                // The bot can see the guild but not its owner.
                ownerTag = "Owner not available";
            }
        }
    } catch {
        // No gateway: everything above keeps its database-sourced value.
    }

    return {
        kind: "view",
        envelope: {
            shell: { ...shell, title: guild.name },
            data: {
                notFound: false,
                guild,
                profile,
                title: profile.heroTitle?.trim() || guild.name,
                blurb:
                    profile.heroBlurb?.trim() ||
                    "A community on the VinDevs network.",
                initials: buildGuildInitials(guild.name),
                memberCount,
                iconUrl,
                bannerUrl,
                joinUrl: joinUrl ?? null,
                ownerTag,
            },
        },
    };
};

export default load;
