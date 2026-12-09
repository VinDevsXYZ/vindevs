import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartments,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    normalizePortfolioReviewAction,
    reviewPortfolio,
} from "@/services/PortfolioReviewService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const action = normalizePortfolioReviewAction(req.body?.action);
    if (!action) {
        return res.status(400).json({
            success: false,
            error: "Unsupported review action.",
        });
    }

    const note = typeof req.body?.note === "string" ? req.body.note : null;

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const access = await resolveStaffAccessSnapshot(session.user.id);
    const canReview =
        isSuperuser ||
        hasDepartments(access, ["marketplace", "admissions_evaluators"]);
    if (!canReview) {
        return res.status(403).json({
            success: false,
            error: "Marketplace + Admissions access required.",
        });
    }

    const result = await reviewPortfolio({
        portfolioId: req.params.id,
        action,
        note,
        reviewerId: session.user.id,
    });

    if (!result.ok) {
        return res
            .status(result.code)
            .json({ success: false, error: result.error });
    }

    return res.json({
        success: true,
        status: result.status,
        overallStatus: result.overallStatus,
        isPublic: result.isPublic,
        publishedAt: result.publishedAt,
        reviewFeedback: result.reviewFeedback,
        importerPaymentRequired: result.importerPaymentRequired,
        importerCheckoutReady: result.importerCheckoutReady,
        ...(result.duplicate ? { duplicate: true } : {}),
    });
}
