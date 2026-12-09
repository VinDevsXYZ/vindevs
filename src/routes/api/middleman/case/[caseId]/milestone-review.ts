import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import { dealActionBlockReason } from "@/services/MiddlemanService/dealFlow";
import {
    reviewMilestone,
    serializeMilestone,
    submitMilestoneForReview,
} from "@/services/MiddlemanService/milestones";

/**
 * Uber-style delivery review flow for a single milestone.
 *
 * POST { milestoneId, action: "submit" | "approve" | "needs_work", note?, url?, comment? }
 * - "submit": developer hands a FUNDED milestone to the client (note + link).
 * - "approve": client accepts a SUBMITTED milestone -> released in one step.
 * - "needs_work": client sends it back to FUNDED with a required comment.
 */
export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const caseId = req.params.caseId;
    if (!caseId) {
        return res.status(400).json({ success: false, error: "Missing caseId." });
    }
    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({ success: false, error: access.error });
    }
    {
        const dealBlockReason = dealActionBlockReason(access.caseRecord, "milestones");
        if (dealBlockReason && !access.roles.isSuperuser) {
            return res.status(409).json({ success: false, error: dealBlockReason });
        }
    }

    const milestoneId =
        typeof req.body?.milestoneId === "string" ? req.body.milestoneId.trim() : "";
    const action = typeof req.body?.action === "string" ? req.body.action.trim() : "";
    if (!milestoneId || !["submit", "approve", "needs_work"].includes(action)) {
        return res.status(400).json({ success: false, error: "Invalid milestone or action." });
    }

    if (action === "submit") {
        if (!access.roles.isDeveloper && !access.roles.isAdmin) {
            return res.status(403).json({
                success: false,
                error: "Only the developer can submit a milestone for review.",
            });
        }
        const result = await submitMilestoneForReview(milestoneId, caseId, {
            note: typeof req.body?.note === "string" ? req.body.note : null,
            url: typeof req.body?.url === "string" ? req.body.url : null,
        });
        if (!result.ok) {
            return res.status(400).json({ success: false, error: result.error });
        }
        return res.json({ success: true, milestone: serializeMilestone(result.milestone) });
    }

    if (!access.roles.isClient && !access.roles.isAdmin) {
        return res.status(403).json({
            success: false,
            error: "Only the client can review a submitted milestone.",
        });
    }
    const result = await reviewMilestone(milestoneId, caseId, {
        outcome: action === "approve" ? "approved" : "needs_work",
        comment: typeof req.body?.comment === "string" ? req.body.comment : null,
    });
    if (!result.ok) {
        return res.status(400).json({ success: false, error: result.error });
    }
    return res.json({ success: true, milestone: serializeMilestone(result.milestone) });
}
