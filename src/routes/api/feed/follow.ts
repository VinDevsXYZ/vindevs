import type { Request, Response } from "express";
import { createRouteRateLimiter } from "@/middleware/security";
import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import { resolveMarketplaceViewer } from "@/services/AuthService/marketplaceAccess";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    findFeedPost,
    listFeedPosts,
    setFeedFollow,
} from "@/services/FeedService";

const follows = createRouteRateLimiter({ windowMs: 60_000, max: 30 });

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session)
        return res
            .status(401)
            .json({ error: "Sign in to follow a developer." });
    if (!verifySessionMutationRequest(req, session.id)) {
        return res
            .status(403)
            .json({ error: "Refresh the page and try again." });
    }
    const { postId, following, followingOnly } = req.body ?? {};
    if (typeof postId !== "string" || typeof following !== "boolean") {
        return res.status(400).json({ error: "Choose a developer to follow." });
    }
    const rate = follows.checkKey(session.user.id);
    if (!rate.allowed) {
        res.setHeader("Retry-After", String(rate.retryAfterSeconds));
        return res.status(429).json({ error: "Try again in a minute." });
    }
    const post = await findFeedPost(postId);
    if (!post || post.authorId === session.user.id) {
        return res
            .status(404)
            .json({ error: "This developer is unavailable." });
    }
    await setFeedFollow(session.user.id, post.authorId, following);
    const viewer = await resolveMarketplaceViewer(session);
    return res.json({
        posts: await listFeedPosts({
            viewerId: session.user.id,
            canSeeIdentities: !viewer.isPublic,
            followingOnly: followingOnly === true,
        }),
    });
}
