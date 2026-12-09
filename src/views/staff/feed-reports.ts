import type { FeedReportsView } from "@contracts/home";
import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    canReviewFeedReports,
    readFeedReports,
} from "@/services/FeedService/moderation";
import type { ViewLoader } from "../_types";

export const load: ViewLoader<FeedReportsView> = async (ctx) => {
    if (!ctx.session)
        return {
            kind: "redirect",
            location: "/login/start?next=/staff/feed-reports",
        };
    if (!(await canReviewFeedReports(ctx.session.user.id)))
        return { kind: "redirect", location: "/staff" };

    const reports = await readFeedReports();
    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Feed reports",
                sessionUser: ctx.sessionUser,
                navActive: "/staff",
                showStaffNav: true,
            },
            data: {
                reports: reports.map((report) => ({
                    ...report,
                    createdAt: report.createdAt.toISOString(),
                })),
                csrfToken: createCsrfToken(ctx.session.id),
            },
        },
    };
};
