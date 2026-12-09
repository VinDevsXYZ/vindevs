import type { Request, Response } from "express";

// Unified into the Staff Workspace; this path now redirects to the matching tab.


// when we started nutted on this, we thought "oh, maybe we'll have a separate page for punishments". but as we built out the workspace, it became clear that it made more sense to unify all staff functions into a single page with multiple tabs. so instead of having a separate route for punishments, we just redirect to the workspace with the "record" tab selected. this way, staff can easily switch between different functions without navigating away from the main workspace.
const forward = (req: Request, res: Response) => {
    const params = new URLSearchParams({ tab: "record" });
    if (typeof req.query.guild === "string") params.set("guild", req.query.guild);
    if (typeof req.query.user === "string") params.set("user", req.query.user);
    return res.redirect(307, `/staff/workspace?${params.toString()}`);
};

export const GET = forward;
export const POST = forward;
