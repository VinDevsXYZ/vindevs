import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    PUBLIC_SOLUTION_STATES,
    markPublicDiscussionSolution,
    type PublicSolutionState,
} from "@/services/PublicKnowledgeService";

const normalizeState = (value: unknown): PublicSolutionState | null | undefined => {
    if (value === null) return null;
    if (value === undefined) return undefined;
    const normalized = String(value ?? "").trim().toUpperCase();
    return PUBLIC_SOLUTION_STATES.includes(normalized as PublicSolutionState)
        ? (normalized as PublicSolutionState)
        : undefined;
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Sign in to update solutions." });
    }

    const messageId =
        req.params.messageId ??
        req.params.id ??
        Object.values(req.params ?? {})[0] ??
        req.path.split("/").filter(Boolean).at(-2) ??
        "";
    const state = normalizeState(req.body?.state);
    if (req.body?.state !== undefined && state === undefined) {
        return res.status(400).json({ success: false, error: "Select a valid solution state." });
    }
    const worked =
        req.body?.worked === true ? true : req.body?.worked === false ? false : null;
    const feedback =
        typeof req.body?.feedback === "string" && req.body.feedback.trim()
            ? req.body.feedback.trim()
            : null;

    try {
        const result = await markPublicDiscussionSolution({
            messageId: String(messageId),
            userId: session.user.id,
            state,
            worked,
            feedback,
        });
        return res.json({ success: true, ...result });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to update solution.";
        const status = message.includes("not found")
            ? 404
            : message.includes("Only the reply author")
              ? 403
              : 400;
        return res.status(status).json({ success: false, error: message });
    }
}
