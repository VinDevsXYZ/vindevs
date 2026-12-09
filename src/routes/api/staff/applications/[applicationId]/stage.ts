import type { Request, Response } from "express";
import { Prisma } from "@/utils/prisma";
import { resolveMarketplaceStatus } from "@/services/MarketplaceStatusService";
import {
    ensureApplicationLeader,
    isUndecidedStaffAppStatus,
    recordStaffApplicationEvent,
    UNDECIDED_STAFF_APP_STATUSES,
    type UndecidedStaffAppStatus,
} from "../_shared";

const normalizeStage = (value: unknown): UndecidedStaffAppStatus | null => {
    if (typeof value !== "string") return null;
    const normalized = value.trim().toLowerCase().replace(/[\s_-]/g, "");
    if (normalized === "pending") return "Pending";
    if (normalized === "underreview" || normalized === "review") {
        return "UnderReview";
    }
    if (normalized === "interview") return "Interview";
    return null;
};

export async function POST(req: Request, res: Response) {
    const applicationId = String(req.params.applicationId ?? "").trim();
    const stage = normalizeStage(req.body?.stage ?? req.body?.status);
    if (!stage) {
        return res.status(400).json({
            success: false,
            error: "Stage must be Pending, UnderReview, or Interview.",
        });
    }

    const auth = await ensureApplicationLeader(req, res, applicationId);
    if (!auth) return;
    const { session, application } = auth;

    if (!isUndecidedStaffAppStatus(application.status)) {
        return res.status(409).json({
            success: false,
            error:
                application.status === "Withdrawn"
                    ? "This application was withdrawn by the applicant."
                    : "This application already has a recorded decision.",
        });
    }

    if (application.status === stage) {
        return res.json({
            success: true,
            application: {
                ...application,
                overallStatus: resolveMarketplaceStatus(application.status, {
                    reviewerId: application.reviewerId,
                }),
            },
        });
    }

    // Conditional write: only move an application that is still undecided, so
    // a concurrent decision/withdraw cannot be overwritten by a stage change.
    const writeResult = await Prisma.staffApplication.updateMany({
        where: {
            id: applicationId,
            status: { in: [...UNDECIDED_STAFF_APP_STATUSES] },
        },
        data: {
            status: stage,
            stage: stage.toLowerCase(),
        },
    });
    if (writeResult.count === 0) {
        const current = await Prisma.staffApplication
            .findUnique({ where: { id: applicationId } })
            .catch(() => null);
        return res.status(409).json({
            success: false,
            error:
                current?.status === "Withdrawn"
                    ? "This application was withdrawn by the applicant."
                    : "This application already has a recorded decision.",
        });
    }
    const updated = await Prisma.staffApplication.findUnique({
        where: { id: applicationId },
    });
    if (!updated) {
        return res
            .status(404)
            .json({ success: false, error: "Application not found." });
    }

    await recordStaffApplicationEvent({
        applicationId,
        actorId: session.user.id,
        type: "stage_changed",
        data: {
            from: application.status,
            to: stage,
            department: application.departmentKey,
            guildId: application.guildId,
        },
    });

    return res.json({
        success: true,
        application: {
            ...updated,
            overallStatus: resolveMarketplaceStatus(updated.status, {
                reviewerId: updated.reviewerId,
            }),
        },
    });
}
