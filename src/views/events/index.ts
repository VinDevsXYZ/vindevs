import {
    CE_ACTIVE_STATES,
    listEvents,
    type CeState,
} from "@/services/CommunityEventsService";
import type { ViewLoader } from "../_types";

type EventRow = Awaited<ReturnType<typeof listEvents>>[number];
export type PublicEventCard = Pick<
    EventRow,
    "slug" | "title" | "summary" | "type" | "state" | "startAt" | "prizeDetail"
>;

const publicCard = ({
    slug,
    title,
    summary,
    type,
    state,
    startAt,
    prizeDetail,
}: EventRow): PublicEventCard => ({
    slug,
    title,
    summary,
    type,
    state,
    startAt,
    prizeDetail,
});

export const load: ViewLoader<{
    active: PublicEventCard[];
    upcoming: PublicEventCard[];
    past: PublicEventCard[];
}> = async (ctx) => {
    const [active, upcoming, past] = await Promise.all([
        listEvents({
            publicOnly: true,
            states: CE_ACTIVE_STATES.filter(
                (state) => state !== "SCHEDULED",
            ) as CeState[],
            limit: 12,
        }),
        listEvents({ publicOnly: true, states: ["SCHEDULED"], limit: 12 }),
        listEvents({
            publicOnly: true,
            states: ["ENDED", "ARCHIVED"],
            limit: 24,
        }),
    ]);
    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Events",
                description:
                    "VinDevs community events: build showcases, design contests and live nights. Enter, vote and collect prizes on the site.",
                navActive: "/events",
                sessionUser: ctx.sessionUser,
                seo: {
                    url: "https://vindevs.xyz/events",
                    keywords: [
                        "roblox development events",
                        "build showcase",
                        "game jam",
                        "vindevs",
                    ],
                },
            },
            data: {
                active: active.map(publicCard),
                upcoming: upcoming.map(publicCard),
                past: past.map(publicCard),
            },
        },
    };
};
