import type { Request, Response } from "express";
import { createRouteRateLimiter } from "@/middleware/security";
import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { resolveMarketplaceViewer } from "@/services/AuthService/marketplaceAccess";
import {
    createFeedPost,
    deleteFeedPost,
    listFeedPosts,
    normalizeFeedBody,
} from "@/services/FeedService";

// Posting is metered per account, not per IP: the point is to stop one person
// flooding the feed, and a shared address should not stop everyone else in a
// classroom or a household posting.
const posts = createRouteRateLimiter({ windowMs: 10 * 60_000, max: 12 });

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    const viewer = await resolveMarketplaceViewer(session);
    return res.json({
        posts: await listFeedPosts({
            viewerId: session?.user.id ?? null,
            canSeeIdentities: !viewer.isPublic,
            followingOnly: req.query.following === "1",
        }),
    });
}

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session)
        return res.status(401).json({ error: "Sign in to post." });
    if (!verifySessionMutationRequest(req, session.id))
        return res
            .status(403)
            .json({ error: "Refresh the page and try again." });

    // Validated before the rate limiter so an empty submission does not spend
    // one of the reader's twelve posts.
    const body = normalizeFeedBody(req.body?.body);
    if (typeof body !== "string") return res.status(400).json(body);

    const rate = posts.checkKey(session.user.id);
    if (!rate.allowed) {
        res.setHeader("Retry-After", String(rate.retryAfterSeconds));
        return res
            .status(429)
            .json({ error: "You have posted a lot just now. Try again shortly." });
    }

    const created = await createFeedPost(session.user.id, body);
    if ("error" in created) return res.status(400).json(created);

    const viewer = await resolveMarketplaceViewer(session);
    return res.status(201).json({
        posts: await listFeedPosts({
            viewerId: session.user.id,
            canSeeIdentities: !viewer.isPublic,
            followingOnly: req.query.following === "1",
        }),
    });
}

export async function DELETE(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) return res.status(401).json({ error: "Sign in first." });
    if (!verifySessionMutationRequest(req, session.id))
        return res
            .status(403)
            .json({ error: "Refresh the page and try again." });

    const postId = typeof req.body?.postId === "string" ? req.body.postId : "";
    // Ownership is enforced inside the write, so a wrong id and someone else's
    // id are the same answer and neither confirms the post exists.
    if (!postId || !(await deleteFeedPost(postId, session.user.id)))
        return res.status(404).json({ error: "That post is not yours." });

    const viewer = await resolveMarketplaceViewer(session);
    return res.json({
        posts: await listFeedPosts({
            viewerId: session.user.id,
            canSeeIdentities: !viewer.isPublic,
            followingOnly: req.query.following === "1",
        }),
    });
}
