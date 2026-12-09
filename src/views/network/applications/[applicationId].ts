// View model for /network/applications/:applicationId — the applicant's own
// view of one network application.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// AUTHORIZATION. The viewer must BE the applicant. Anyone else, including a
// superuser, gets "not found" rather than "forbidden", because a 403 confirms
// that an application exists for that id and lets someone enumerate other
// communities' submissions. Superusers review at /staff/network, which carries
// its own gate; there is deliberately no staff branch here.
//
// THE TIMELINE IS FILTERED HERE, NOT AT RENDER. The internal note thread, the
// claim state and the reviewer's identity are not for the applicant at any
// status, and `APPLICANT_VISIBLE_EVENTS` is an allow-list so a new internal
// event type is invisible by default instead of leaking until somebody
// remembers to exclude it. That filter used to run in the template. It cannot
// stay there: this model is serialized to JSON for the Next.js surface, and
// everything in `events` is readable by whoever can open the page, template or
// not. Filtering late would ship the internal thread in the page payload.

import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    APPLICANT_VISIBLE_EVENTS,
    getApplication,
    getMemberById,
    isUndecidedApplicationStatus,
    listApplicationEvents,
} from "@/services/GuildNetworkService";
import { queryString } from "../../_context";
import type { ViewLoader, ViewResult } from "../../_types";

const SEO_DESCRIPTION =
    "Your application to the VinDevs Guild & Partner Network.";

type Application = NonNullable<Awaited<ReturnType<typeof getApplication>>>;
type ApplicationEvent = Awaited<
    ReturnType<typeof listApplicationEvents>
>[number];

export type NetworkApplicationViewData = {
    application: Application;
    /** Already filtered to the events an applicant may see. */
    events: ApplicationEvent[];
    member: Awaited<ReturnType<typeof getMemberById>> | null;
    csrfToken: string;
    /** Still undecided, so the applicant can still act on it. */
    open: boolean;
    changesRequested: boolean;
    /** Rejected or withdrawn — the end of this application's road. */
    decided: boolean;
    /** Where "apply again" goes, which differs for a Partner application. */
    applyHref: string;
    /** Arrived straight from the form, so the page congratulates them once. */
    justSubmitted: boolean;
};

export const load: ViewLoader<NetworkApplicationViewData> = async (
    ctx,
): Promise<ViewResult<NetworkApplicationViewData>> => {
    // Public read is the rule everywhere else in this product. This page is
    // the exception on purpose: it is one person's application, and there is
    // nothing on it a visitor could be shown.
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: `/login/start?next=${encodeURIComponent(
                ctx.originalUrl || ctx.path,
            )}`,
        };
    }
    const session = ctx.session;

    const applicationId = String(ctx.params.applicationId ?? "");
    const application = await getApplication(applicationId);

    const notFound: ViewResult<NetworkApplicationViewData> = {
        kind: "error",
        status: 404,
        code: "application_not_found",
        message:
            "It may have been removed, or it belongs to a different account. Applications you submitted are listed on your network dashboard.",
        shell: {
            title: "Application not found",
            description: SEO_DESCRIPTION,
            navActive: "/network",
            sessionUser: ctx.sessionUser,
            showStaffNav: ctx.showStaffNav,
            seo: { robots: "noindex, nofollow" },
        },
    };

    if (!application) return notFound;
    // Same answer as a missing row, deliberately.
    if (application.applicantId !== session.user.id) return notFound;

    const [events, member] = await Promise.all([
        listApplicationEvents(application.id),
        application.memberId
            ? getMemberById(application.memberId)
            : Promise.resolve(null),
    ]);

    return {
        kind: "view",
        envelope: {
            shell: {
                title: `${application.communityName} - Your application`,
                description: SEO_DESCRIPTION,
                navActive: "/network",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                // One person's private application. No canonical URL is
                // declared: a canonical is a claim that this page is worth
                // indexing under it.
                seo: { robots: "noindex, nofollow" },
            },
            data: {
                application,
                events: events.filter((event) =>
                    APPLICANT_VISIBLE_EVENTS.has(event.type),
                ),
                member,
                csrfToken: createCsrfToken(session.id),
                open: isUndecidedApplicationStatus(application.status),
                changesRequested: application.status === "CHANGES_REQUESTED",
                decided:
                    application.status === "REJECTED" ||
                    application.status === "WITHDRAWN",
                applyHref:
                    application.kind === "PARTNER"
                        ? "/network/apply?kind=partner"
                        : "/network/apply",
                justSubmitted: queryString(ctx, "submitted") === "1",
            },
        },
    };
};

export default load;
