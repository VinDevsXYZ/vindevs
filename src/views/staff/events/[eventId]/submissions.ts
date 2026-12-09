// View model for /staff/events/:eventId/submissions — moderate entries.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// A missing event is a `view` with status 404 rather than an `error`, because
// the page it renders is the CE workspace with an empty state inside it: the
// surface exists, the record does not. An `error` result would lose the rail
// and the counts and answer a bare sentence.

import {
    canModerateEvent,
    getEventById,
    listSubmissions,
    readSubmissionForm,
    type CeFormField,
} from "@/services/CommunityEventsService";
import { queryString } from "../../../_context";
import type { ViewLoader, ViewResult } from "../../../_types";
import { ceShell, resolveCeView, type CeChrome } from "../_ce";

export const SUBMISSION_VIEWS = [
    { key: "pending", label: "Needs review", status: ["PENDING"] },
    {
        key: "approved",
        label: "Approved",
        status: ["APPROVED", "SHORTLISTED", "WINNER"],
    },
    { key: "rejected", label: "Rejected", status: ["REJECTED", "WITHDRAWN"] },
    { key: "all", label: "All", status: [] as string[] },
] as const;

export type SubmissionsViewData = {
    ce: CeChrome;
    notFound: boolean;
    event: Awaited<ReturnType<typeof getEventById>> | null;
    views: Array<{ key: string; label: string }>;
    activeView: string;
    submissions: Awaited<ReturnType<typeof listSubmissions>>;
    /** The event's own submission form, used to label the stored fields. */
    form: CeFormField[];
    canModerate: boolean;
};

export const load: ViewLoader<SubmissionsViewData> = async (
    ctx,
): Promise<ViewResult<SubmissionsViewData>> => {
    const resolved = await resolveCeView(ctx, {
        activePath: "/staff/events/all",
        crumbs: [
            { label: "Community Events", href: "/staff/events" },
            { label: "Submissions" },
        ],
    });
    if (!resolved.ok) return resolved.result;

    const eventId = String(ctx.params.eventId ?? "");
    const event = await getEventById(eventId);
    if (!event) {
        return {
            kind: "view",
            status: 404,
            envelope: {
                shell: ceShell(ctx, resolved.context, "Event not found"),
                data: {
                    ce: {
                        ...resolved.chrome,
                        crumbs: [
                            { label: "Community Events", href: "/staff/events" },
                            { label: "Not found" },
                        ],
                    },
                    notFound: true,
                    event: null,
                    views: [],
                    activeView: "pending",
                    submissions: [],
                    form: [],
                    canModerate: false,
                },
            },
        };
    }

    const viewKey = queryString(ctx, "view") ?? "pending";
    const view =
        SUBMISSION_VIEWS.find((entry) => entry.key === viewKey) ??
        SUBMISSION_VIEWS[0];
    const submissions = await listSubmissions(eventId, {
        status: view.status.length ? [...view.status] : undefined,
    });

    return {
        kind: "view",
        envelope: {
            shell: ceShell(ctx, resolved.context, `Submissions - ${event.title}`),
            data: {
                ce: resolved.chrome,
                notFound: false,
                event,
                views: SUBMISSION_VIEWS.map((entry) => ({
                    key: entry.key,
                    label: entry.label,
                })),
                activeView: view.key,
                submissions,
                form: readSubmissionForm(event),
                canModerate: canModerateEvent(resolved.chrome.access, event),
            },
        },
    };
};

export default load;
