// View model for /profile/applications — the applicant's own staff
// applications.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// THE EVENT FILTER IS A DISCLOSURE BOUNDARY, SO IT RUNS HERE. Internal review
// activity — notes, claim traffic, the reviewer's deliberations — is not for
// the applicant, and `APPLICANT_VISIBLE_EVENTS` is an allow-list so a new
// internal event type is invisible by default rather than leaking until
// someone remembers to exclude it. It used to run in the template. It cannot
// stay there now that this model is also served as JSON: everything in the
// payload is readable by whoever can open the page.
//
// `eventsByApplication` and `guildNames` are plain objects, NOT Maps. A Map
// serializes to `{}` with no error, which here would quietly empty every
// timeline and fall back to showing each application's id as its server name.

import { getGuildById } from "@/services/GuildService";
import { Prisma } from "@/utils/prisma";
import type { ViewLoader, ViewResult } from "../_types";

export type ApplicantEvent = {
    applicationId: string;
    type: string;
    data: unknown;
    createdAt: Date;
};

type StaffApplication = Awaited<
    ReturnType<typeof Prisma.staffApplication.findMany>
>[number];

export const UNDECIDED_STATUSES = new Set([
    "Pending",
    "UnderReview",
    "Interview",
]);

/** Internal review activity (notes, claims) stays invisible to applicants. */
const APPLICANT_VISIBLE_EVENTS = new Set([
    "submitted",
    "claimed",
    "stage_changed",
    "approved",
    "denied",
    "withdrawn",
    "notified",
    "enrolled",
]);

export type ProfileApplicationsViewData = {
    applications: StaffApplication[];
    /** applicationId -> the events this applicant may see, oldest first. */
    eventsByApplication: Record<string, ApplicantEvent[]>;
    /** guildId -> server name, falling back to the id when it cannot resolve. */
    guildNames: Record<string, string>;
    /** Still in play, so still withdrawable. */
    activeCount: number;
    decidedCount: number;
};

export const load: ViewLoader<ProfileApplicationsViewData> = async (
    ctx,
): Promise<ViewResult<ProfileApplicationsViewData>> => {
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: "/login/start?next=/profile/applications",
        };
    }
    const session = ctx.session;

    const applications = await Prisma.staffApplication
        .findMany({
            where: { applicantId: session.user.id },
            orderBy: { updatedAt: "desc" },
            take: 60,
        })
        .catch(() => [] as StaffApplication[]);

    const events = applications.length
        ? ((await Prisma.staffApplicationEvent
              .findMany({
                  where: {
                      applicationId: {
                          in: applications.map((application) => application.id),
                      },
                  },
                  orderBy: { createdAt: "asc" },
                  take: 600,
              })
              .catch(() => [])) as ApplicantEvent[])
        : [];

    const eventsByApplication: Record<string, ApplicantEvent[]> = {};
    for (const event of events) {
        if (!APPLICANT_VISIBLE_EVENTS.has(event.type)) continue;
        (eventsByApplication[event.applicationId] ??= []).push(event);
    }

    // One lookup per distinct server rather than one per application: an
    // applicant who applied to the same guild four times should not cost four
    // round trips.
    const guildNames: Record<string, string> = {};
    await Promise.all(
        [...new Set(applications.map((application) => application.guildId))].map(
            async (guildId) => {
                const guild = await getGuildById(guildId).catch(() => null);
                // The id is a worse label than a name but a better one than
                // nothing, and it is what the page has always shown.
                guildNames[guildId] = guild?.name ?? guildId;
            },
        ),
    );

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "My applications",
                navActive: "/profile",
                sessionUser: ctx.sessionUser,
                showStaffNav: Boolean(ctx.sessionUser?.staffGuilds?.length),
            },
            data: {
                applications,
                eventsByApplication,
                guildNames,
                activeCount: applications.filter((application) =>
                    UNDECIDED_STATUSES.has(String(application.status)),
                ).length,
                decidedCount: applications.filter((application) =>
                    ["Approved", "Denied"].includes(String(application.status)),
                ).length,
            },
        },
    };
};

export default load;
