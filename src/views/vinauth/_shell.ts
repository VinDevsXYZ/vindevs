import type { ViewContext, ViewShell } from "../_types";

export const vinAuthShell = (ctx: ViewContext, title: string): ViewShell => ({
    title,
    navActive: "/login",
    bodyClassName: "vinauth-page",
    sessionUser: ctx.sessionUser,
});
