// View model for /staff/events — the CE team's overview.
//
// Phase 2 of docs/frontend-rebuild-plan.md. Six parallel reads plus three
// things derived from them: which phase of the month it is, whether the
// recording handoff is due, and whether this viewer's tier lets them see the
// request queue. All three are read decisions, so they resolve here rather
// than inside the template.

import {
    getCeMetrics,
    getMonthOverview,
    listEventsForStaff,
    listGiveaways,
    listRequests,
    monthKey,
    recordingHandoffDue,
    tierAtLeast,
} from "@/services/CommunityEventsService";
import type { ViewLoader, ViewResult } from "../../_types";
import { ceShell, resolveCeView, type CeChrome } from "./_ce";

export type EventsOverviewData = {
    ce: CeChrome;
    month: string;
    overview: Awaited<ReturnType<typeof getMonthOverview>>;
    currentPhase: Awaited<ReturnType<typeof getMonthOverview>>["phases"][number];
    myEvents: Awaited<ReturnType<typeof listEventsForStaff>>;
    requests: Awaited<ReturnType<typeof listRequests>>;
    giveaways: Awaited<ReturnType<typeof listGiveaways>>;
    metrics: Awaited<ReturnType<typeof getCeMetrics>>;
    handoff: ReturnType<typeof recordingHandoffDue>;
    /** Senior and above; the queue is not shown to CE staff below that. */
    canSeeQueue: boolean;
};

export const load: ViewLoader<EventsOverviewData> = async (
    ctx,
): Promise<ViewResult<EventsOverviewData>> => {
    const resolved = await resolveCeView(ctx, {
        activePath: "/staff/events",
        crumbs: [{ label: "Community Events" }, { label: "Overview" }],
    });
    if (!resolved.ok) return resolved.result;
    const { access } = resolved.chrome;

    const now = new Date();
    const month = monthKey(now);
    const [overview, myEvents, requests, giveaways, metrics] =
        await Promise.all([
            getMonthOverview(month, now),
            listEventsForStaff(access.userId),
            listRequests({ status: ["PENDING", "REVIEWED"], limit: 6 }),
            listGiveaways({
                status: ["SUBMITTED", "UNDER_REVIEW", "APPROVED", "LIVE"],
                limit: 6,
            }),
            getCeMetrics(now),
        ]);

    return {
        kind: "view",
        envelope: {
            shell: ceShell(
                ctx,
                resolved.context,
                "Community Events",
                "Run VinDevs events, giveaways and prize delivery.",
            ),
            data: {
                ce: resolved.chrome,
                month,
                overview,
                currentPhase:
                    overview.phases.find((phase) => phase.current) ??
                    overview.phases[0],
                myEvents,
                requests,
                giveaways,
                metrics,
                handoff: recordingHandoffDue(now),
                canSeeQueue: tierAtLeast(access.tier, "senior"),
            },
        },
    };
};

export default load;
