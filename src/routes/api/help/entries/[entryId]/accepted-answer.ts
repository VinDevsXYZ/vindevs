import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { markPublicDiscussionAcceptedAnswer } from "@/services/PublicKnowledgeService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Sign in to accept an answer." });
    }

    const messageId = String(req.body?.messageId ?? "").trim();
    if (!messageId) {
        return res.status(400).json({ success: false, error: "messageId is required." });
    }

    const entryId =
        req.params.entryId ??
        req.params.id ??
        Object.values(req.params ?? {})[0] ??
        req.path.split("/").filter(Boolean).at(-2) ??
        "";

    try {
        const result = await markPublicDiscussionAcceptedAnswer({
            entryIdOrPublicId: String(entryId),
            messageId,
            userId: session.user.id,
        });
        return res.json({ success: true, ...result });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to accept this answer.";
        const status = message.includes("not found")
            ? 404
            : message.includes("Only the discussion author")
              ? 403
              : 400;
        return res.status(status).json({ success: false, error: message });
    }
}
