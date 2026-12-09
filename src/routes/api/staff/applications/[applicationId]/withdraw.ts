import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@/utils/prisma";
import {
    isUndecidedStaffAppStatus,
    recordStaffApplicationEvent,
    UNDECIDED_STAFF_APP_STATUSES,
} from "../_shared";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    const applicationId = String(req.params.applicationId ?? "").trim();
    if (!applicationId) {
        return res
            .status(400)
            .json({ success: false, error: "Missing application ID." });
    }

    const application = await Prisma.staffApplication.findUnique({
        where: { id: applicationId },
    });
    if (!application) {
        return res
            .status(404)
            .json({ success: false, error: "Application not found." });
    }
    if (application.applicantId !== session.user.id) {
        return res.status(403).json({
            success: false,
            error: "You can only withdraw your own applications.",
        });
    }
    if (!isUndecidedStaffAppStatus(application.status)) {
        return res.status(409).json({
            success: false,
            error:
                application.status === "Withdrawn"
                    ? "This application is already withdrawn."
                    : "This application already has a recorded decision.",
        });
    }

    // Conditional write: only withdraw an application that is still
    // undecided, so a withdrawal racing a concurrent decision cannot clobber
    // the recorded outcome.
    const writeResult = await Prisma.staffApplication.updateMany({
        where: {
            id: applicationId,
            status: { in: [...UNDECIDED_STAFF_APP_STATUSES] },
        },
        data: {
            status: "Withdrawn",
            withdrawnAt: new Date(),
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
                    ? "This application is already withdrawn."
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
        type: "withdrawn",
        data: {
            department: application.departmentKey,
            guildId: application.guildId,
        },
    });

    return res.json({ success: true, application: updated });
}
