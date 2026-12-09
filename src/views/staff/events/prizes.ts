// View model for /staff/events/prizes — prize delivery.
//
// Phase 2 of docs/frontend-rebuild-plan.md. Senior and above. The "All" view
// passes no status filter at all, which is why the table carries an empty
// status list rather than a list of every status.

import { listAwards } from "@/services/CommunityEventsService";
import { queryString } from "../../_context";
import type { ViewLoader, ViewResult } from "../../_types";
import { ceShell, resolveCeView, type CeChrome } from "./_ce";

export const PRIZE_VIEWS = [
    {
        key: "open",
        label: "Needs action",
        status: ["MANUAL_TASK", "FAILED", "PENDING"],
    },
    { key: "delivered", label: "Delivered", status: ["DELIVERED"] },
    { key: "all", label: "All", status: [] as string[] },
] as const;

export type PrizeQueueData = {
    ce: CeChrome;
    views: Array<{ key: string; label: string }>;
    activeView: string;
    awards: Awaited<ReturnType<typeof listAwards>>;
};

export const load: ViewLoader<PrizeQueueData> = async (
    ctx,
): Promise<ViewResult<PrizeQueueData>> => {
    const resolved = await resolveCeView(ctx, {
        minimumTier: "senior",
        activePath: "/staff/events/prizes",
        crumbs: [
            { label: "Community Events", href: "/staff/events" },
            { label: "Prizes" },
        ],
    });
    if (!resolved.ok) return resolved.result;

    const viewKey = queryString(ctx, "view") ?? "open";
    const view =
        PRIZE_VIEWS.find((entry) => entry.key === viewKey) ?? PRIZE_VIEWS[0];
    const awards = await listAwards({
        status: view.status.length ? [...view.status] : undefined,
        limit: 200,
    });

    return {
        kind: "view",
        envelope: {
            shell: ceShell(ctx, resolved.context, "Prizes"),
            data: {
                ce: resolved.chrome,
                views: PRIZE_VIEWS.map((entry) => ({
                    key: entry.key,
                    label: entry.label,
                })),
                activeView: view.key,
                awards,
            },
        },
    };
};

export default load;
