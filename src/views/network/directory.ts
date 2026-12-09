import type { NetworkDirectoryViewData } from "@contracts/network";
import {
    LIMITS,
    TIER_LABELS,
    listDirectory,
} from "@/services/GuildNetworkService";
import { absoluteUrl } from "../_context";
import type { ViewContext, ViewResult } from "../_types";

const filters = [
    { key: "all", label: "All communities", tier: "ALL" },
    { key: "guild", label: TIER_LABELS.GUILD, tier: "GUILD" },
    { key: "partner", label: TIER_LABELS.PARTNER, tier: "PARTNER" },
] as const;

const description =
    "The communities participating in the VinDevs Guild & Partner Network. A listing means a community participates in the network; it is not a VinDevs endorsement of that community.";

export type NetworkDirectoryData = NetworkDirectoryViewData<Date>;

const readDirectory = async (
    ctx: ViewContext,
): Promise<NetworkDirectoryData> => {
    const query =
        typeof ctx.query.q === "string"
            ? ctx.query.q.trim().slice(0, LIMITS.communityName)
            : "";
    const tier =
        typeof ctx.query.tier === "string"
            ? ctx.query.tier.toLowerCase()
            : "all";
    const filter = filters.find((option) => option.key === tier) ?? filters[0];
    const members = await listDirectory({
        tier: filter.tier,
        query,
        take: 200,
    });
    return {
        query,
        tierKey: filter.key,
        filtered: Boolean(query) || filter.tier !== "ALL",
        queryLimit: LIMITS.communityName,
        tierLabels: TIER_LABELS,
        filters,
        members: members.map((member) => ({
            slug: member.slug,
            name: member.name,
            tagline: member.tagline,
            logoUrl: member.logoUrl,
            inviteMemberCount: member.inviteMemberCount,
            focusAreas: member.focusAreas.slice(0, 2),
            createdAt: member.createdAt,
            tier: member.tier,
            status: member.status,
            verified: member.verified,
        })),
    };
};

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<NetworkDirectoryData>> => ({
    kind: "view",
    envelope: {
        shell: {
            title: "Guild & Partner Network directory",
            description,
            navActive: "/network",
            sessionUser: ctx.sessionUser,
            showStaffNav: ctx.showStaffNav,
            seo: { url: absoluteUrl(ctx, "/network/directory"), description },
        },
        data: await readDirectory(ctx),
    },
});
