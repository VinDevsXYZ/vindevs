// View model for /staff/events/:eventId/voting — the voting rounds.
//
// Phase 2 of docs/frontend-rebuild-plan.md. `phase` travels as the raw phase
// rather than its label: which round the event is in is data, what that round
// is called on screen is copy, and copy belongs to the surface.

import {
    getEventById,
    isCeSeniorOrAbove,
    resolveVotingPhase,
    tallyEvent,
} from "@/services/CommunityEventsService";
import type { ViewLoader, ViewResult } from "../../../_types";
import { ceShell, resolveCeView, type CeChrome } from "../_ce";

export type EventVotingData = {
    ce: CeChrome;
    notFound: boolean;
    event: Awaited<ReturnType<typeof getEventById>> | null;
    phase: Awaited<ReturnType<typeof resolveVotingPhase>> | null;
    tally: Awaited<ReturnType<typeof tallyEvent>>;
    /** Entries through to a later round, which is what the page ranks. */
    shortlisted: Awaited<ReturnType<typeof tallyEvent>>;
    canConfirm: boolean;
    inPublicRound: boolean;
};

export const load: ViewLoader<EventVotingData> = async (
    ctx,
): Promise<ViewResult<EventVotingData>> => {
    const resolved = await resolveCeView(ctx, {
        activePath: "/staff/events/all",
        crumbs: [
            { label: "Community Events", href: "/staff/events" },
            { label: "Voting" },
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
                    phase: null,
                    tally: [],
                    shortlisted: [],
                    canConfirm: false,
                    inPublicRound: false,
                },
            },
        };
    }

    const [phase, tally] = await Promise.all([
        resolveVotingPhase(event),
        tallyEvent(event.id),
    ]);

    return {
        kind: "view",
        envelope: {
            shell: ceShell(ctx, resolved.context, `Voting - ${event.title}`),
            data: {
                ce: resolved.chrome,
                notFound: false,
                event,
                phase,
                tally,
                shortlisted: tally.filter(
                    (row) =>
                        row.status === "SHORTLISTED" || row.status === "WINNER",
                ),
                canConfirm: isCeSeniorOrAbove(resolved.chrome.access),
                inPublicRound: phase === "PUBLIC",
            },
        },
    };
};

export default load;
