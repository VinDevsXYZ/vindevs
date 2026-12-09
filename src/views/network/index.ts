// View model for /network — the public Guild & Partner Network landing page.
//
// Extracted from src/routes/network/index.ts in Phase 2 of
// docs/frontend-rebuild-plan.md. The page route now renders this; /api/view/
// network serves the same object as JSON.
//
// Note what travels in the model and why: the rules, commitments and Partner
// standards are constants in GuildNetworkService/definitions.ts, and the
// Next.js app may not import the services layer (apps/web/AGENTS.md — VinDB is
// single-writer and in-process). So anything the page renders FROM a service
// constant has to arrive as data. A view model that carried only the query
// results would leave the rebuilt page with nothing to render.

import {
    NETWORK_COMMITMENTS,
    NETWORK_RULES,
    NETWORK_RULES_VERSION,
    PARTNER_EVENT_SUPPORT_USD_PER_MONTH,
    PARTNER_GRACE_DAYS,
    PARTNER_STANDARDS,
    countDirectory,
} from "@/services/GuildNetworkService";
import type {
    NetworkDirectoryCounts,
    NetworkViewData,
} from "@contracts/network";
import { absoluteUrl } from "../_context";
import type { ViewLoader, ViewResult } from "../_types";

export type { NetworkDirectoryCounts } from "@contracts/network";

export const SEO = {
    title: "Guild & Partner Network",
    description:
        "Independent Roblox development communities connected through shared VinDevs infrastructure. Guild membership is free. Partner status is reviewed before it is subscribed to, and verification is never sold.",
};

/**
 * Reduces countDirectory()'s tier tally into the three numbers the page
 * prints. Lives here rather than in the template so the rebuilt page does not
 * have to re-derive them, and so "unavailable" and "genuinely empty" stay
 * distinguishable — the page says something different for each, and printing
 * zeros for a failed query would dress a fault up as traction.
 */
const summariseDirectory = (
    counts: Array<{ tier: string; _count: { _all: number } }> | null,
): NetworkDirectoryCounts => {
    if (!counts) return { available: false };
    const guilds =
        counts.find((entry) => entry.tier === "GUILD")?._count._all ?? 0;
    const partners =
        counts.find((entry) => entry.tier === "PARTNER")?._count._all ?? 0;
    const total = counts.reduce((sum, entry) => sum + entry._count._all, 0);
    return {
        available: true,
        total,
        guilds,
        partners,
        empty: guilds === 0 && partners === 0,
    };
};

export const load: ViewLoader<NetworkViewData> = async (
    ctx,
): Promise<ViewResult<NetworkViewData>> => {
    // Public read: no session is required to see any of this. A count query
    // that fails must not take the landing page down with it.
    const counts = await countDirectory().catch(() => null);

    return {
        kind: "view",
        envelope: {
            shell: {
                title: SEO.title,
                description: SEO.description,
                navActive: "/network",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: {
                    url: absoluteUrl(ctx, "/network"),
                    description: SEO.description,
                },
            },
            data: {
                directory: summariseDirectory(counts),
                rules: NETWORK_RULES,
                rulesVersion: NETWORK_RULES_VERSION,
                commitments: NETWORK_COMMITMENTS,
                partnerStandards: PARTNER_STANDARDS,
                partnerGraceDays: PARTNER_GRACE_DAYS,
                partnerEventSupportUsdPerMonth:
                    PARTNER_EVENT_SUPPORT_USD_PER_MONTH,
            },
        },
    };
};

export default load;
