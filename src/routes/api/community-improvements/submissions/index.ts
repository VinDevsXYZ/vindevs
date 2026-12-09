import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    CommunityImprovementError,
    listMyCommunityImprovementSubmissions,
    submitCommunityImprovement,
} from "@/services/CommunityImprovementEventService";

const sendError = (res: Response, error: unknown, fallback: string) => {
    const status =
        error instanceof CommunityImprovementError ? error.status : 500;
    const message = error instanceof Error ? error.message : fallback;
    const code =
        error instanceof CommunityImprovementError
            ? error.code
            : "COMMUNITY_IMPROVEMENT_ERROR";
    return res.status(status).json({ success: false, error: message, code });
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    try {
        const submissions = await listMyCommunityImprovementSubmissions(
            session.user.id
        );
        return res.json({ success: true, submissions });
    } catch (error) {
        return sendError(res, error, "Unable to load submissions.");
    }
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    try {
        const submission = await submitCommunityImprovement({
            ...(req.body ?? {}),
            userAgent: String(req.headers["user-agent"] ?? ""),
            user: {
                id: session.user.id,
                username: session.user.username,
                displayName: session.user.globalName ?? session.user.username,
            },
        });
        return res.json({ success: true, submission });
    } catch (error) {
        return sendError(res, error, "Unable to submit suggestion.");
    }
}
