import type { Request, Response } from "express";
import { Prisma } from "@/utils/prisma";
import { resolveMarketplaceStatus } from "@/services/MarketplaceStatusService";
import {
    ensureApplicationLeader,
    isUndecidedStaffAppStatus,
    recordStaffApplicationEvent,
} from "../_shared";

export async function POST(req: Request, res: Response) {
    const applicationId = String(req.params.applicationId ?? "").trim();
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

    if (application.claimedById === session.user.id) {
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

    const previousClaimerId = application.claimedById ?? null;
    // Conditional write: the status guard in the where clause keeps a claim
    // from racing a concurrent decision/withdraw/stage change. Claiming pulls
    // a fresh application into active review; interview stage claims keep
    // their stage.
    const writeResult = await Prisma.staffApplication.updateMany({
        where:
            application.status === "Pending"
                ? { id: applicationId, status: "Pending" }
                : {
                      id: applicationId,
                      status: { in: ["UnderReview", "Interview"] },
                  },
        data:
            application.status === "Pending"
                ? { claimedById: session.user.id, status: "UnderReview" }
                : { claimedById: session.user.id },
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
                    : isUndecidedStaffAppStatus(current?.status)
                      ? "This application changed while you were claiming it. Refresh and try again."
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
        type: "claimed",
        data: {
            department: application.departmentKey,
            guildId: application.guildId,
            ...(previousClaimerId ? { previousClaimerId } : {}),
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
