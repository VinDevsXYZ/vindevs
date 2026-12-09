// View model for /staff/events/metrics — CE programme numbers.
//
// Phase 2 of docs/frontend-rebuild-plan.md. Management only.

import { getCeMetrics, listEvents } from "@/services/CommunityEventsService";
import type { ViewLoader, ViewResult } from "../../_types";
import { ceShell, resolveCeView, type CeChrome } from "./_ce";

export type EventMetricsData = {
    ce: CeChrome;
    metrics: Awaited<ReturnType<typeof getCeMetrics>>;
    /** The recent closed events the figures are drawn from. */
    finished: Awaited<ReturnType<typeof listEvents>>;
};

export const load: ViewLoader<EventMetricsData> = async (
    ctx,
): Promise<ViewResult<EventMetricsData>> => {
    const resolved = await resolveCeView(ctx, {
        minimumTier: "management",
        activePath: "/staff/events/metrics",
        crumbs: [
            { label: "Community Events", href: "/staff/events" },
            { label: "Metrics" },
        ],
    });
    if (!resolved.ok) return resolved.result;

    const [metrics, finished] = await Promise.all([
        getCeMetrics(),
        listEvents({ states: ["ENDED", "ARCHIVED"], limit: 40 }),
    ]);

    return {
        kind: "view",
        envelope: {
            shell: ceShell(ctx, resolved.context, "Metrics"),
            data: { ce: resolved.chrome, metrics, finished },
        },
    };
};

export default load;
