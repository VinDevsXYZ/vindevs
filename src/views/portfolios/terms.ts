import type { ViewLoader } from "../_types";

export const load: ViewLoader<null> = async (ctx) => ({
    kind: "view",
    envelope: {
        shell: {
            title: "Portfolio Terms",
            navActive: "/portfolios",
            sessionUser: ctx.sessionUser,
            showStaffNav: ctx.showStaffNav,
        },
        data: null,
    },
});
