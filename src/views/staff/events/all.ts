// View model for /staff/events/all — every event, filtered by lifecycle view.
//
// Phase 2 of docs/frontend-rebuild-plan.md. The VIEWS table moves into the
// loader with the query it drives: which states a tab means is a read
// decision, and leaving it in the template would mean the rebuilt page had to
// guess at the state machine.

import {
    CE_ACTIVE_STATES,
    listEvents,
    type CeState,
} from "@/services/CommunityEventsService";
import { queryString } from "../../_context";
import type { ViewLoader, ViewResult } from "../../_types";
import { ceShell, resolveCeView, type CeChrome } from "./_ce";

export const EVENT_VIEWS = [
    { key: "active", label: "Active", states: CE_ACTIVE_STATES },
    { key: "drafts", label: "Drafts", states: ["DRAFT"] as CeState[] },
    { key: "ended", label: "Ended", states: ["ENDED"] as CeState[] },
    {
        key: "archive",
        label: "Archive",
        states: ["ARCHIVED", "CANCELLED"] as CeState[],
    },
] as const;

export type EventsAllViewData = {
    ce: CeChrome;
    views: Array<{ key: string; label: string }>;
    activeView: string;
    events: Awaited<ReturnType<typeof listEvents>>;
};

export const load: ViewLoader<EventsAllViewData> = async (
    ctx,
): Promise<ViewResult<EventsAllViewData>> => {
    const resolved = await resolveCeView(ctx, {
        activePath: "/staff/events/all",
        crumbs: [
            { label: "Community Events", href: "/staff/events" },
            { label: "All events" },
        ],
    });
    if (!resolved.ok) return resolved.result;

    const viewKey = queryString(ctx, "view") ?? "active";
    const view =
        EVENT_VIEWS.find((entry) => entry.key === viewKey) ?? EVENT_VIEWS[0];
    const events = await listEvents({ states: [...view.states], limit: 150 });

    return {
        kind: "view",
        envelope: {
            shell: ceShell(ctx, resolved.context, "All events"),
            data: {
                ce: resolved.chrome,
                views: EVENT_VIEWS.map((entry) => ({
                    key: entry.key,
                    label: entry.label,
                })),
                activeView: view.key,
                events,
            },
        },
    };
};

export default load;
