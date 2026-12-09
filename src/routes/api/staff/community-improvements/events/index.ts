import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    CommunityImprovementError,
    createCommunityImprovementEvent,
    listCommunityImprovementEvents,
} from "@/services/CommunityImprovementEventService";

const sendError = (res: Response, error: unknown, fallback: string) => {
    const status =
        error instanceof CommunityImprovementError ? error.status : 500;
    const message = error instanceof Error ? error.message : fallback;
    return res.status(status).json({
        success: false,
        error: message,
        code:
            error instanceof CommunityImprovementError
                ? error.code
                : "COMMUNITY_IMPROVEMENT_ERROR",
    });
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
        const events = await listCommunityImprovementEvents(session.user.id);
        return res.json({ success: true, events });
    } catch (error) {
        return sendError(res, error, "Unable to load community events.");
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
        const event = await createCommunityImprovementEvent(
            session.user.id,
            req.body ?? {}
        );
        return res.json({ success: true, event });
    } catch (error) {
        return sendError(res, error, "Unable to create community event.");
    }
}
