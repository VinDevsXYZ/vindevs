import type { Request, Response } from "express";
import { createRouteRateLimiter } from "@/middleware/security";
import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { toggleFeedPostLike } from "@/services/FeedService";

// Generous, because the honest use of this endpoint is a reader working down
// the feed. It exists to stop a script, not a person.
const likes = createRouteRateLimiter({ windowMs: 60_000, max: 60 });

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) return res.status(401).json({ error: "Sign in to react." });
    if (!verifySessionMutationRequest(req, session.id))
        return res
            .status(403)
            .json({ error: "Refresh the page and try again." });

    const rate = likes.checkKey(session.user.id);
    if (!rate.allowed) {
        res.setHeader("Retry-After", String(rate.retryAfterSeconds));
        return res.status(429).json({ error: "Slow down a moment." });
    }

    const postId = typeof req.body?.postId === "string" ? req.body.postId : "";
    const result = postId
        ? await toggleFeedPostLike(postId, session.user.id)
        : null;
    if (!result) return res.status(404).json({ error: "That post is gone." });
    return res.json(result);
}
