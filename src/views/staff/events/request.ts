// View model for /staff/events/request — submit an event request.
//
// Phase 2 of docs/frontend-rebuild-plan.md. Open to any CE staff member; the
// page lists the requests this viewer has raised, so the read is scoped to
// their own id rather than to the queue.

import { listRequests } from "@/services/CommunityEventsService";
import type { ViewLoader, ViewResult } from "../../_types";
import { ceShell, resolveCeView, type CeChrome } from "./_ce";

export type EventRequestFormData = {
    ce: CeChrome;
    mine: Awaited<ReturnType<typeof listRequests>>;
};

export const load: ViewLoader<EventRequestFormData> = async (
    ctx,
): Promise<ViewResult<EventRequestFormData>> => {
    const resolved = await resolveCeView(ctx, {
        activePath: "/staff/events",
        crumbs: [
            { label: "Community Events", href: "/staff/events" },
            { label: "Event request" },
        ],
    });
    if (!resolved.ok) return resolved.result;

    const mine = await listRequests({
        requestedBy: resolved.chrome.access.userId,
        limit: 20,
    });

    return {
        kind: "view",
        envelope: {
            shell: ceShell(ctx, resolved.context, "Submit an event request"),
            data: { ce: resolved.chrome, mine },
        },
    };
};

export default load;
