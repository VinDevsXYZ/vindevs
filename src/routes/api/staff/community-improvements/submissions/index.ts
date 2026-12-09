import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    CommunityImprovementError,
    listCommunityImprovementSubmissionsForStaff,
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
        const submissions = await listCommunityImprovementSubmissionsForStaff(
            session.user.id,
            {
                eventId: req.query.eventId,
                status: req.query.status,
                type: req.query.type,
                severity: req.query.severity,
                assignedReviewerId: req.query.assignedReviewerId,
                query: req.query.q,
                limit: req.query.limit,
            }
        );
        return res.json({ success: true, submissions });
    } catch (error) {
        return sendError(res, error, "Unable to load submissions.");
    }
}
