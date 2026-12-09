import type { Request, Response } from "express";
import { createRouteRateLimiter } from "@/middleware/security";
import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { findFeedPost } from "@/services/FeedService";
import { reportFeedPost } from "@/services/FeedService/moderation";

const reports = createRouteRateLimiter({ windowMs: 60_000, max: 6 });

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session)
        return res.status(401).json({ error: "Sign in to report a post." });
    if (!verifySessionMutationRequest(req, session.id)) {
        return res
            .status(403)
            .json({ error: "Refresh the page and try again." });
    }
    const postId = typeof req.body?.postId === "string" ? req.body.postId : "";
    const reason =
        typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (!reason || reason.length > 500) {
        return res
            .status(400)
            .json({ error: "Explain the problem in 500 characters or fewer." });
    }
    const rate = reports.checkKey(session.user.id);
    if (!rate.allowed) {
        res.setHeader("Retry-After", String(rate.retryAfterSeconds));
        return res.status(429).json({ error: "Try again in a minute." });
    }
    const post = await findFeedPost(postId);
    if (!post || post.authorId === session.user.id) {
        return res
            .status(404)
            .json({ error: "This post is unavailable to report." });
    }
    await reportFeedPost(post, session.user.id, reason);
    return res.status(201).json({ ok: true });
}
