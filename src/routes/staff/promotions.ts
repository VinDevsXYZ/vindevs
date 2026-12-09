import type { Request, Response } from "express";

// Unified into the Staff Workspace; this path now redirects to the matching tab.
const forward = (req: Request, res: Response) => {
    const params = new URLSearchParams({ tab: "promotions" });
    if (typeof req.query.guild === "string") params.set("guild", req.query.guild);
    if (typeof req.query.user === "string") params.set("user", req.query.user);
    return res.redirect(307, `/staff/workspace?${params.toString()}`);
};

export const GET = forward;
export const POST = forward;
