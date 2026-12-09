import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    CommunityImprovementError,
    grantCommunityImprovementReward,
    listCommunityImprovementRewardsForSubmission,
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
    const submissionId = String(req.params.submissionId ?? "").trim();
    if (!submissionId) {
        return res.status(400).json({
            success: false,
            error: "Submission id is required.",
        });
    }

    try {
        const rewards = await listCommunityImprovementRewardsForSubmission(
            session.user.id,
            submissionId
        );
        return res.json({ success: true, rewards });
    } catch (error) {
        return sendError(res, error, "Unable to load rewards.");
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
    const submissionId = String(req.params.submissionId ?? "").trim();
    if (!submissionId) {
        return res.status(400).json({
            success: false,
            error: "Submission id is required.",
        });
    }

    try {
        const rewards = await grantCommunityImprovementReward(
            session.user.id,
            submissionId,
            req.body ?? {}
        );
        return res.json({ success: true, rewards });
    } catch (error) {
        return sendError(res, error, "Unable to grant reward.");
    }
}
