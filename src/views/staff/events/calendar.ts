// View model for /staff/events/calendar — the monthly CE cycle.
//
// Phase 2 of docs/frontend-rebuild-plan.md. The month comes from the query and
// is validated here rather than in the template: an unparseable ?month= falls
// back to the current month, which is a read decision, and a page that trusted
// the parameter would query on whatever string arrived.

import {
    getMonthOverview,
    monthKey,
    recordingHandoffDue,
} from "@/services/CommunityEventsService";
import { queryString } from "../../_context";
import type { ViewLoader, ViewResult } from "../../_types";
import { ceShell, resolveCeView, type CeChrome } from "./_ce";

export const CE_MONTH_PATTERN = /^\d{4}-\d{2}$/;

export type EventCalendarData = {
    ce: CeChrome;
    /** Always a valid YYYY-MM, whatever the query said. */
    month: string;
    overview: Awaited<ReturnType<typeof getMonthOverview>>;
    handoff: ReturnType<typeof recordingHandoffDue>;
};

export const load: ViewLoader<EventCalendarData> = async (
    ctx,
): Promise<ViewResult<EventCalendarData>> => {
    const resolved = await resolveCeView(ctx, {
        activePath: "/staff/events/calendar",
        crumbs: [
            { label: "Community Events", href: "/staff/events" },
            { label: "Calendar" },
        ],
    });
    if (!resolved.ok) return resolved.result;

    const now = new Date();
    const requested = queryString(ctx, "month") ?? "";
    const month = CE_MONTH_PATTERN.test(requested) ? requested : monthKey(now);
    const overview = await getMonthOverview(month, now);

    return {
        kind: "view",
        envelope: {
            shell: ceShell(ctx, resolved.context, "Calendar"),
            data: {
                ce: resolved.chrome,
                month,
                overview,
                handoff: recordingHandoffDue(now),
            },
        },
    };
};

export default load;
