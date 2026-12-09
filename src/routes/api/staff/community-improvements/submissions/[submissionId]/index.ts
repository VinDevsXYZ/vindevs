import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@/utils/prisma";
import {
    CommunityImprovementError,
    listCommunityImprovementNotesForSubmission,
    listCommunityImprovementRewardsForSubmission,
    updateCommunityImprovementSubmissionForStaff,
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
        const submission = await Prisma.communityImprovementSubmission.findUnique({
            where: { id: submissionId },
        });
        if (!submission) {
            return res.status(404).json({
                success: false,
                error: "Submission not found.",
            });
        }
        const [notes, rewards] = await Promise.all([
            listCommunityImprovementNotesForSubmission(
                session.user.id,
                submissionId
            ),
            listCommunityImprovementRewardsForSubmission(
                session.user.id,
                submissionId
            ),
        ]);
        return res.json({ success: true, submission, notes, rewards });
    } catch (error) {
        return sendError(res, error, "Unable to load submission.");
    }
}

export async function PATCH(req: Request, res: Response) {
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
        const submission = await updateCommunityImprovementSubmissionForStaff(
            session.user.id,
            submissionId,
            req.body ?? {}
        );
        return res.json({ success: true, submission });
    } catch (error) {
        return sendError(res, error, "Unable to update submission.");
    }
}
