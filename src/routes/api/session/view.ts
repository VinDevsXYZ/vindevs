import type { Request, Response } from "express";
import {
    resolveSessionFromRequest,
    resolveStaffResumeRoute,
    updateSessionLastStaffRoute,
} from "@/services/AuthService/sessionStore";
import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import { logWarn } from "@/utils/logger";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }
    if (!verifySessionMutationRequest(req, session.id)) {
        logWarn("Blocked session view update with invalid CSRF", {
            userId: session.user.id,
        });
        return res.status(403).json({
            success: false,
            error: "Invalid session update request.",
        });
    }

    const path = typeof req.body?.path === "string" ? req.body.path : "";
    const updatedSession = updateSessionLastStaffRoute(session.id, path);

    return res.json({
        success: true,
        lastStaffRoute: resolveStaffResumeRoute(updatedSession ?? session, "/staff"),
    });
}
