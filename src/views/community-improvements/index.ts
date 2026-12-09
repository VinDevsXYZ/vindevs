// View model for /community-improvements — the launch improvement event.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// The event's state decides what the page offers: "planned" shows the rules,
// "open" shows the form, and anything after shows the result. That is a read
// decision, and the loader reports it rather than letting the surface infer it
// from dates.
//
// Both side reads degrade on their own. A leaderboard that cannot be built
// shows an empty board rather than taking the event page down, and a signed-out
// visitor simply has no submissions of their own.

import {
    getCommunityImprovementLeaderboard,
    getCurrentCommunityImprovementEvent,
    listMyCommunityImprovementSubmissions,
} from "@/services/CommunityImprovementEventService";
import type { ViewLoader, ViewResult } from "../_types";

export type CommunityImprovementData = {
    event: NonNullable<
        Awaited<ReturnType<typeof getCurrentCommunityImprovementEvent>>
    >["event"] | null;
    /** "planned" when there is no event at all. */
    state: string;
    /**
     * The board, or an empty one. The fallback carries the event it was asked
     * about so the page can still name it when the board itself failed.
     */
    leaderboard: {
        event: CommunityImprovementData["event"];
        rows: Awaited<
            ReturnType<typeof getCommunityImprovementLeaderboard>
        >["rows"];
        hidden?: boolean;
    };
    /** This visitor's own submissions; empty when signed out. */
    mySubmissions: Awaited<
        ReturnType<typeof listMyCommunityImprovementSubmissions>
    >;
};

export const load: ViewLoader<CommunityImprovementData> = async (
    ctx,
): Promise<ViewResult<CommunityImprovementData>> => {
    const current = await getCurrentCommunityImprovementEvent();
    const event = current?.event ?? null;

    const [leaderboard, mySubmissions] = await Promise.all([
        getCommunityImprovementLeaderboard(event?.id ?? null).catch(() => ({
            event,
            rows: [],
        })),
        ctx.session
            ? listMyCommunityImprovementSubmissions(ctx.session.user.id).catch(
                  () => [],
              )
            : Promise.resolve([]),
    ]);

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Community Improvement Event",
                description:
                    "Help improve VinDevs during launch by reporting bugs, suggesting improvements, and earning reviewed rewards.",
                navActive: "/community-improvements",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
            data: {
                event,
                state: current?.state ?? "planned",
                leaderboard,
                mySubmissions,
            },
        },
    };
};

export default load;
