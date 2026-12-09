import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { votePublicDiscussionMessage } from "@/services/PublicKnowledgeService";

const normalizeVote = (value: unknown) => {
    const vote = String(value ?? "").trim().toLowerCase();
    return vote === "up" || vote === "down" || vote === "helpful" ? vote : null;
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Sign in to vote." });
    }

    const vote = normalizeVote(req.body?.vote);
    if (!vote) {
        return res.status(400).json({ success: false, error: "Select a valid vote." });
    }

    const messageId =
        req.params.messageId ??
        req.params.id ??
        Object.values(req.params ?? {})[0] ??
        req.path.split("/").filter(Boolean).at(-2) ??
        "";

    try {
        const result = await votePublicDiscussionMessage({
            messageId: String(messageId),
            userId: session.user.id,
            vote,
        });
        return res.json({ success: true, ...result });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to record vote.";
        return res.status(message.includes("not found") ? 404 : 400).json({
            success: false,
            error: message,
        });
    }
}
