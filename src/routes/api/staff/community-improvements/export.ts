import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    CommunityImprovementError,
    exportCommunityImprovementSubmissions,
} from "@/services/CommunityImprovementEventService";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    try {
        const exported = await exportCommunityImprovementSubmissions(
            session.user.id,
            {
                eventId: req.query.eventId,
                format: req.query.format,
            }
        );
        res.setHeader("Content-Type", exported.contentType);
        res.setHeader(
            "Content-Disposition",
            `attachment; filename="${exported.fileName}"`
        );
        return res.send(exported.body);
    } catch (error) {
        const status =
            error instanceof CommunityImprovementError ? error.status : 500;
        const message =
            error instanceof Error
                ? error.message
                : "Unable to export submissions.";
        return res.status(status).json({
            success: false,
            error: message,
            code:
                error instanceof CommunityImprovementError
                    ? error.code
                    : "COMMUNITY_IMPROVEMENT_ERROR",
        });
    }
}
