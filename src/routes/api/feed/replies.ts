import type { Request, Response } from "express";
import { createRouteRateLimiter } from "@/middleware/security";
import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import { resolveMarketplaceViewer } from "@/services/AuthService/marketplaceAccess";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    createFeedReply,
    findFeedPost,
    normalizeFeedBody,
    readFeedReplies,
    removeFeedReply,
} from "@/services/FeedService";

const writes = createRouteRateLimiter({ windowMs: 60_000, max: 12 });

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const postId = typeof req.query.postId === "string" ? req.query.postId : "";
    if (!postId || !(await findFeedPost(postId))) {
        return res.status(404).json({ error: "This post is unavailable." });
    }
    const session = resolveSessionFromRequest(req);
    const viewer = await resolveMarketplaceViewer(session);
    return res.json({
        replies: await readFeedReplies(postId, {
            viewerId: session?.user.id ?? null,
            canSeeIdentities: !viewer.isPublic,
        }),
    });
}

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) return res.status(401).json({ error: "Sign in to reply." });
    if (!verifySessionMutationRequest(req, session.id)) {
        return res
            .status(403)
            .json({ error: "Refresh the page and try again." });
    }

    const postId = typeof req.body?.postId === "string" ? req.body.postId : "";
    const parentReplyId =
        typeof req.body?.parentReplyId === "string"
            ? req.body.parentReplyId.trim() || null
            : null;
    const body = normalizeFeedBody(req.body?.body);
    if (typeof body !== "string") return res.status(400).json(body);
    const rate = writes.checkKey(session.user.id);
    if (!rate.allowed) {
        res.setHeader("Retry-After", String(rate.retryAfterSeconds));
        return res
            .status(429)
            .json({ error: "Give it a minute before posting again." });
    }
    if (!postId || !(await findFeedPost(postId))) {
        return res.status(404).json({ error: "This post is unavailable." });
    }
    const replyResult = await createFeedReply(
        postId,
        session.user.id,
        body,
        parentReplyId,
    );
    if ("error" in replyResult) {
        return res.status(400).json(replyResult);
    }
    const viewer = await resolveMarketplaceViewer(session);
    return res.status(201).json({
        replies: await readFeedReplies(postId, {
            viewerId: session.user.id,
            canSeeIdentities: !viewer.isPublic,
        }),
    });
}

export async function DELETE(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) return res.status(401).json({ error: "Sign in first." });
    if (!verifySessionMutationRequest(req, session.id)) {
        return res
            .status(403)
            .json({ error: "Refresh the page and try again." });
    }
    const { postId, replyId } = req.body ?? {};
    if (
        typeof postId !== "string" ||
        typeof replyId !== "string" ||
        !(await removeFeedReply(postId, replyId, session.user.id))
    ) {
        return res.status(404).json({ error: "This reply is unavailable." });
    }
    return res.json({ ok: true });
}
