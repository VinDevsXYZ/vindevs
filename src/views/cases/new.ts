import type { ViewLoader } from "../_types";

export const load: ViewLoader<null> = async (ctx) => {
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: `/login/start?redirect=${encodeURIComponent(ctx.originalUrl || "/cases/new")}`,
        };
    }
    return {
        kind: "view",
        envelope: {
            shell: {
                title: "New deal",
                description: "Start a protected VinDevs deal.",
                seo: { robots: "noindex, nofollow" },
                navActive: "/workspaces",
                bodyClassName: "deal-wiz-page",
                sessionUser: ctx.sessionUser,
            },
            data: null,
        },
    };
};
