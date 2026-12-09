// View model for /events/:slug — the public event page.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// One page carries the whole member journey: register interest, join, submit,
// vote, and read the result afterwards. Which of those is on screen is decided
// by the event's state and the viewer's eligibility, so nobody is shown a
// control that will only refuse them. All of that eligibility is resolved
// here, because a surface that decided it from raw state would eventually
// disagree with the API that enforces it.
//
// A DRAFT OR STAFF-ONLY EVENT IS NOT A 403. It is a page that does not exist,
// because "this exists but not for you" leaks the programme before it is
// announced. Staff see it; everyone else gets the same answer they would get
// for a slug that was never real.
//
// `votedIds` is an array, not a Set: this model is serialized to JSON, and a
// Set arrives as `{}`, which would silently un-tick every vote the viewer has
// already cast and invite them to vote twice.

import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    DEFAULT_SUBMISSION_FORM,
    getEventBySlug,
    getMySubmission,
    getParticipation,
    listMyVotes,
    readSubmissionForm,
    resolveCeAccess,
    resolveVoteEligibility,
    resultsVisible,
    tallyEvent,
    votableSubmissions,
} from "@/services/CommunityEventsService";
import type { ViewLoader, ViewResult } from "../_types";

type CommunityEvent = NonNullable<Awaited<ReturnType<typeof getEventBySlug>>>;

export type EventDetailViewData = {
    event: CommunityEvent;
    /** True when the viewer is community-events staff. */
    isStaffViewer: boolean;
    isSubmissionEvent: boolean;
    participation: Awaited<ReturnType<typeof getParticipation>> | null;
    mySubmission: Awaited<ReturnType<typeof getMySubmission>> | null;
    voteEligibility: Awaited<ReturnType<typeof resolveVoteEligibility>> | null;
    /** Submissions this viewer may vote on in the current phase. */
    ballot: Awaited<ReturnType<typeof votableSubmissions>>;
    /** Submission ids this viewer has already voted for. Array, never a Set. */
    votedIds: string[];
    /** Empty until results are visible to this viewer. */
    tally: Awaited<ReturnType<typeof tallyEvent>>;
    winners: Awaited<ReturnType<typeof tallyEvent>>;
    showResults: boolean;
    /** The event's own form, or the default when it has not defined one. */
    submissionForm: ReturnType<typeof readSubmissionForm>;
    csrfToken?: string;
};

export const load: ViewLoader<EventDetailViewData> = async (
    ctx,
): Promise<ViewResult<EventDetailViewData>> => {
    const slug = String(ctx.params.slug ?? "");
    const event = await getEventBySlug(slug);

    const access = ctx.session
        ? await resolveCeAccess(ctx.session.user.id)
        : null;
    const isStaffViewer = Boolean(access?.isCeStaff);

    const visible =
        event &&
        (isStaffViewer ||
            (event.visibility === "PUBLIC" &&
                !["DRAFT", "CANCELLED"].includes(event.state)));

    if (!event || !visible) {
        return {
            kind: "error",
            status: 404,
            code: "event_not_found",
            message:
                "It may not have been published yet, or the link is out of date.",
            shell: {
                title: "Event not found",
                description:
                    "That event does not exist or has not been published.",
                navActive: "/events",
                sessionUser: ctx.sessionUser ?? undefined,
            },
        };
    }

    const userId = ctx.session?.user.id ?? null;
    const isSubmissionEvent = event.type === "SUBMISSION";

    const [participation, mySubmission, voteEligibility] = await Promise.all([
        userId ? getParticipation(userId, event.id) : Promise.resolve(null),
        userId && isSubmissionEvent
            ? getMySubmission(userId, event.id)
            : Promise.resolve(null),
        isSubmissionEvent
            ? resolveVoteEligibility(userId, event)
            : Promise.resolve(null),
    ]);

    const showResults = resultsVisible(event, access);
    const [ballot, myVotes, tally] = await Promise.all([
        voteEligibility?.phase
            ? votableSubmissions(event, voteEligibility.phase)
            : Promise.resolve([]),
        userId && voteEligibility?.phase
            ? listMyVotes(userId, event.id, voteEligibility.phase)
            : Promise.resolve([]),
        showResults ? tallyEvent(event.id) : Promise.resolve([]),
    ]);

    const form = readSubmissionForm(event);

    return {
        kind: "view",
        envelope: {
            shell: {
                title: event.title,
                description:
                    event.summary ||
                    `${event.title} is a VinDevs community event. Enter, vote and collect prizes on the site.`,
                navActive: "/events",
                sessionUser: ctx.sessionUser ?? undefined,
                seo: {
                    // The site's own canonical, not the request origin: a
                    // localhost capture of this would ship as the canonical.
                    url: `https://vindevs.xyz/events/${event.slug}`,
                    image: event.bannerUrl
                        ? { url: event.bannerUrl, alt: `${event.title} banner` }
                        : undefined,
                    robots:
                        event.visibility === "PUBLIC"
                            ? undefined
                            : "noindex, nofollow",
                },
            },
            data: {
                event,
                isStaffViewer,
                isSubmissionEvent,
                participation,
                mySubmission,
                voteEligibility,
                ballot,
                votedIds: myVotes.map((row) => row.submissionId),
                tally,
                winners: tally
                    .filter((row) => row.status === "WINNER")
                    .sort((a, b) => (a.placement ?? 99) - (b.placement ?? 99)),
                showResults,
                submissionForm: form.length ? form : DEFAULT_SUBMISSION_FORM,
                csrfToken: ctx.session
                    ? createCsrfToken(ctx.session.id)
                    : undefined,
            },
        },
    };
};

export default load;
