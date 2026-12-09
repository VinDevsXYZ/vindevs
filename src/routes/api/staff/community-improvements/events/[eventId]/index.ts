import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    CommunityImprovementError,
    updateCommunityImprovementEvent,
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

export async function PATCH(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const eventId = String(req.params.eventId ?? "").trim();
    if (!eventId) {
        return res.status(400).json({
            success: false,
            error: "Event id is required.",
        });
    }

    try {
        const event = await updateCommunityImprovementEvent(
            session.user.id,
            eventId,
            req.body ?? {}
        );
        return res.json({ success: true, event });
    } catch (error) {
        return sendError(res, error, "Unable to update community event.");
    }
}
