// View model for /staff/events/giveaways — the sponsor giveaway queue.
//
// Phase 2 of docs/frontend-rebuild-plan.md. The VIEWS table moves with the
// query it drives: which statuses "Needs review" means is a read decision.

import { listGiveaways } from "@/services/CommunityEventsService";
import { queryString } from "../../../_context";
import type { ViewLoader, ViewResult } from "../../../_types";
import { ceShell, resolveCeView, type CeChrome } from "../_ce";

export const GIVEAWAY_VIEWS = [
    {
        key: "review",
        label: "Needs review",
        status: ["SUBMITTED", "UNDER_REVIEW", "CHANGES_REQUESTED"],
    },
    { key: "ready", label: "Ready to launch", status: ["APPROVED"] },
    {
        key: "live",
        label: "Running",
        status: ["LIVE", "DRAWING", "AWAITING_ACKNOWLEDGEMENT"],
    },
    {
        key: "settled",
        label: "Settled",
        status: ["ENDED", "REJECTED", "CANCELLED"],
    },
] as const;

export type GiveawayQueueData = {
    ce: CeChrome;
    views: Array<{ key: string; label: string }>;
    activeView: string;
    giveaways: Awaited<ReturnType<typeof listGiveaways>>;
};

export const load: ViewLoader<GiveawayQueueData> = async (
    ctx,
): Promise<ViewResult<GiveawayQueueData>> => {
    const resolved = await resolveCeView(ctx, {
        activePath: "/staff/events/giveaways",
        crumbs: [
            { label: "Community Events", href: "/staff/events" },
            { label: "Giveaways" },
        ],
    });
    if (!resolved.ok) return resolved.result;

    const viewKey = queryString(ctx, "view") ?? "review";
    const view =
        GIVEAWAY_VIEWS.find((entry) => entry.key === viewKey) ??
        GIVEAWAY_VIEWS[0];
    const giveaways = await listGiveaways({
        status: [...view.status],
        limit: 120,
    });

    return {
        kind: "view",
        envelope: {
            shell: ceShell(ctx, resolved.context, "Giveaways"),
            data: {
                ce: resolved.chrome,
                views: GIVEAWAY_VIEWS.map((entry) => ({
                    key: entry.key,
                    label: entry.label,
                })),
                activeView: view.key,
                giveaways,
            },
        },
    };
};

export default load;
