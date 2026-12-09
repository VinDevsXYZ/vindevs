import type { Request, Response } from "express";
import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    canReviewFeedReports,
    resolveFeedReport,
} from "@/services/FeedService/moderation";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) return res.status(401).json({ error: "Sign in first." });
    if (
        !verifySessionMutationRequest(req, session.id) ||
        !(await canReviewFeedReports(session.user.id))
    ) {
        return res
            .status(403)
            .json({ error: "You can’t review feed reports." });
    }
    const { id, decision } = req.body ?? {};
    if (
        typeof id !== "string" ||
        (decision !== "dismiss" && decision !== "remove")
    ) {
        return res
            .status(400)
            .json({ error: "Choose how to resolve this report." });
    }
    if (!(await resolveFeedReport(id, session.user.id, decision))) {
        return res
            .status(404)
            .json({
                error: "This report has already been resolved or is unavailable.",
            });
    }
    return res.json({ ok: true });
}
