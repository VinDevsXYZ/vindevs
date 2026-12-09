// View model for /classes — upcoming workshops and live classes.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// `liveAttendance` is a plain object keyed by class id, NOT a Map. The view
// model is serialized to JSON for the Next.js surface, where a Map arrives as
// `{}` with no error anywhere — the attendee counts would silently vanish and
// every live class would read as empty.
//
// Only LIVE classes get an attendance snapshot. It is a per-class call, and
// asking for a count on a class that has not started is a number nobody can
// act on.

import {
    isClassHost,
    listUpcomingPublicClasses,
    resolveClassAttendeeSnapshot,
} from "@/services/ClassScheduleService";
import type { ViewLoader, ViewResult } from "../_types";

type PublicClass = Awaited<
    ReturnType<typeof listUpcomingPublicClasses>
>[number];

export type ClassesViewData = {
    classes: PublicClass[];
    /** classId -> attendees right now. Live classes only; JSON-safe. */
    liveAttendance: Record<string, number>;
    /** Whether to offer the hosting console. */
    isHost: boolean;
};

export const load: ViewLoader<ClassesViewData> = async (
    ctx,
): Promise<ViewResult<ClassesViewData>> => {
    const classes = await listUpcomingPublicClasses(50);

    const liveAttendance: Record<string, number> = {};
    await Promise.all(
        classes
            .filter((entry) => entry.status === "LIVE")
            .map(async (entry) => {
                const snapshot = await resolveClassAttendeeSnapshot(
                    entry,
                ).catch(() => null);
                // A snapshot that fails leaves the key absent rather than
                // writing 0: "we could not count" is not "nobody is here".
                if (snapshot) liveAttendance[entry.id] = snapshot.total;
            }),
    );

    // Deliberately uncaught, as it was on the page. Swallowing a failure here
    // would hide the hosting console from a host, who would read that as
    // having lost access; a 500 at least says something went wrong.
    const isHost = ctx.session ? await isClassHost(ctx.session.user.id) : false;

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Class schedule",
                description:
                    "Upcoming workshops and live classes hosted across the VinDevs network.",
                navActive: "/classes",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
            data: { classes, liveAttendance, isHost },
        },
    };
};

export default load;
