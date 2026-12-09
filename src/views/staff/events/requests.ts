// View model for /staff/events/requests — the CE request queue.
//
// Phase 2 of docs/frontend-rebuild-plan.md. Senior and above; the filter table
// moves with the query it drives, and `isManagement` travels as data because
// which decisions the queue offers depends on it.

import { listRequests } from "@/services/CommunityEventsService";
import { queryString } from "../../_context";
import type { ViewLoader, ViewResult } from "../../_types";
import { ceShell, resolveCeView, type CeChrome } from "./_ce";

export const REQUEST_FILTERS = [
    {
        key: "open",
        label: "Open",
        statuses: ["PENDING", "REVIEWED", "CHANGES_REQUESTED"],
    },
    { key: "pending", label: "Untouched", statuses: ["PENDING"] },
    { key: "reviewed", label: "Reviewed", statuses: ["REVIEWED"] },
    {
        key: "decided",
        label: "Decided",
        statuses: ["APPROVED", "DENIED", "WITHDRAWN"],
    },
] as const;

export type EventRequestsViewData = {
    ce: CeChrome;
    filters: Array<{ key: string; label: string }>;
    activeFilter: string;
    requests: Awaited<ReturnType<typeof listRequests>>;
    /** Only management can decide a request; seniors can review it. */
    isManagement: boolean;
};

export const load: ViewLoader<EventRequestsViewData> = async (
    ctx,
): Promise<ViewResult<EventRequestsViewData>> => {
    const resolved = await resolveCeView(ctx, {
        minimumTier: "senior",
        activePath: "/staff/events/requests",
        crumbs: [
            { label: "Community Events", href: "/staff/events" },
            { label: "Request queue" },
        ],
    });
    if (!resolved.ok) return resolved.result;

    const filterKey = queryString(ctx, "filter") ?? "open";
    const filter =
        REQUEST_FILTERS.find((entry) => entry.key === filterKey) ??
        REQUEST_FILTERS[0];
    const requests = await listRequests({
        status: [...filter.statuses],
        limit: 120,
    });

    return {
        kind: "view",
        envelope: {
            shell: ceShell(
                ctx,
                resolved.context,
                "Request queue",
                "Review and decide CE requests.",
            ),
            data: {
                ce: resolved.chrome,
                filters: REQUEST_FILTERS.map((entry) => ({
                    key: entry.key,
                    label: entry.label,
                })),
                activeFilter: filter.key,
                requests,
                isManagement: resolved.chrome.access.tier === "management",
            },
        },
    };
};

export default load;
