import {
    listAllNews,
    listAllSocials,
    listAllSpectatorChannels,
} from "@/services/DiscoveryService";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { listAllVideoChannels } from "@/services/VideoFeedService";
import { listAllXAccounts } from "@/services/XFeedService";
import type { ViewContext, ViewResult } from "../../_types";

const loadDiscovery = async () => {
    const [channels, news, socials, videoChannels, xAccounts] =
        await Promise.all([
            listAllSpectatorChannels(),
            listAllNews(),
            listAllSocials(),
            listAllVideoChannels(),
            listAllXAccounts(),
        ]);
    return {
        channels: channels.map(
            ({ id, label, guildId, channelId, enabled }) => ({
                id,
                label,
                guildId,
                channelId,
                enabled,
            }),
        ),
        news: news.map(({ id, title, category, pinned, published }) => ({
            id,
            title,
            category,
            pinned,
            published,
        })),
        socials: socials.map((link) => ({
            id: link.id,
            label: link.label,
            kind: link.kind,
            url: link.url,
            platform: link.platform,
            handle: link.handle,
            metricValue: link.metricValue,
            metricLabel: link.metricLabel,
            accent: link.accent,
            avatarUrl: link.avatarUrl,
            bannerUrl: link.bannerUrl,
            description: link.description,
        })),
        videoChannels: videoChannels.map((channel) => ({
            id: channel.id,
            label: channel.label,
            channelRef: channel.channelRef,
            channelUrl: channel.channelUrl,
            lastSyncedAt: channel.lastSyncedAt,
            lastVideoCount: channel.lastVideoCount,
            lastError: channel.lastError,
        })),
        xAccounts: xAccounts.map((account) => ({
            id: account.id,
            label: account.label,
            username: account.username,
            profileImageUrl: account.profileImageUrl,
            accountUrl: account.accountUrl,
            lastSyncedAt: account.lastSyncedAt,
            lastPostCount: account.lastPostCount,
            lastError: account.lastError,
        })),
        xApiConfigured: Boolean(process.env.X_BEARER_TOKEN?.trim()),
    };
};

export type StaffDiscoveryData = Awaited<ReturnType<typeof loadDiscovery>>;

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<StaffDiscoveryData>> => {
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: "/login/start?next=/staff/discovery",
        };
    }

    const userId = ctx.session.user.id;
    const superuser = canManageVinDevsStaff(userId);
    const access = await resolveStaffAccessSnapshot(userId).catch(() => null);
    if (!(superuser || (access && hasDepartment(access, "administration")))) {
        return { kind: "redirect", location: "/staff" };
    }

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Discovery manager",
                navActive: "/staff",
                sessionUser: ctx.sessionUser,
                showStaffNav: true,
            },
            data: await loadDiscovery(),
        },
    };
};
