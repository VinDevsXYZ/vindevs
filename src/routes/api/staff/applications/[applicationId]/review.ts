import type { Request, Response } from "express";
import { Prisma } from "@/utils/prisma";
import {
    buildCard,
    cardStaffLog,
    facts,
    body,
    quote,
} from "@/utils/discordMessageLayout";
import { recordEngagementEvent } from "@/services/EngagementGiveawayService";
import { resolveMarketplaceStatus } from "@/services/MarketplaceStatusService";
import { sendUserDirectMessage } from "@/services/MessagingService";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { enrollStaffMember } from "@/services/StaffOSService/membership";
import type { StaffDepartmentKey } from "@/services/StaffService/definitions";
import { runDetachedTask } from "@/utils/backgroundTask";
import {
    buildCareersReviewUrl,
    ensureApplicationLeader,
    isUndecidedStaffAppStatus,
    recordStaffApplicationEvent,
    resolveStaffDepartmentLabel,
    UNDECIDED_STAFF_APP_STATUSES,
} from "../_shared";

const MIN_DENY_REASON_LENGTH = 8;

type EnrollmentOutcome = {
    attempted: boolean;
    status: "enrolled" | "already_staffed" | "failed" | "skipped";
    rank?: string;
    error?: string;
};

const normalizeDecision = (value: unknown) => {
    if (typeof value !== "string") return null;
    const normalized = value.trim().toLowerCase();
    if (normalized === "approved" || normalized === "approve") return "Approved";
    if (normalized === "denied" || normalized === "deny") return "Denied";
    return null;
};

export async function POST(req: Request, res: Response) {
    const applicationId = String(req.params.applicationId ?? "").trim();
    const decision = normalizeDecision(req.body?.status ?? req.body?.decision);
    if (!decision) {
        return res.status(400).json({ success: false, error: "Invalid status." });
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

    const reviewerMessage =
        typeof req.body?.reviewerMessage === "string"
            ? req.body.reviewerMessage.trim().slice(0, 1200)
            : null;
    if (
        decision === "Denied" &&
        (!reviewerMessage || reviewerMessage.length < MIN_DENY_REASON_LENGTH)
    ) {
        return res.status(400).json({
            success: false,
            error: "Denials require a reason of at least 8 characters.",
        });
    }

    // Conditional write: only decide an application that is still undecided,
    // so a concurrent approve/deny/withdraw cannot double-fire the decision
    // side effects (events, DMs, enrollment).
    const decisionAt = new Date();
    const writeResult = await Prisma.staffApplication.updateMany({
        where: {
            id: applicationId,
            status: { in: [...UNDECIDED_STAFF_APP_STATUSES] },
        },
        data: {
            status: decision,
            reviewerId: session.user.id,
            reviewerMessage,
            decisionAt,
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
        type: decision === "Approved" ? "approved" : "denied",
        data: {
            department: application.departmentKey,
            guildId: application.guildId,
            ...(reviewerMessage ? { reason: reviewerMessage } : {}),
        },
    });

    const departmentKey = application.departmentKey as StaffDepartmentKey;
    const departmentLabel = resolveStaffDepartmentLabel(
        application.departmentKey,
    );

    let enrollment: EnrollmentOutcome = { attempted: false, status: "skipped" };
    if (decision === "Approved") {
        const existingAssignment = await Prisma.staffDepartmentAssignment
            .findFirst({
                where: {
                    userId: application.applicantId,
                    department: departmentKey,
                    active: true,
                    OR: [{ guildId: application.guildId }, { guildId: null }],
                },
            })
            .catch(() => null);
        if (existingAssignment) {
            enrollment = { attempted: false, status: "already_staffed" };
        } else {
            try {
                await enrollStaffMember({
                    userId: application.applicantId,
                    guildId: application.guildId,
                    department: departmentKey,
                    rank: "trial",
                    actorId: session.user.id,
                    source: "application",
                    reason: `Approved staff application ${applicationId}`,
                });
                enrollment = {
                    attempted: true,
                    status: "enrolled",
                    rank: "trial",
                };
                await recordStaffApplicationEvent({
                    applicationId,
                    actorId: session.user.id,
                    type: "enrolled",
                    data: {
                        department: application.departmentKey,
                        guildId: application.guildId,
                        rank: "trial",
                    },
                });
            } catch (error) {
                console.error(
                    "Failed to auto-enroll approved staff applicant:",
                    error,
                );
                enrollment = {
                    attempted: true,
                    status: "failed",
                    error:
                        error instanceof Error
                            ? error.message
                            : "Enrollment failed.",
                };
            }
        }
    }

    const applicantCard = buildCard({
        tone: decision === "Approved" ? "success" : "warning",
        title:
            decision === "Approved"
                ? `You're in, welcome to ${departmentLabel}`
                : `Decision on your ${departmentLabel} application`,
        blocks: [
            facts([
                { label: "Department", value: departmentLabel },
                { label: "Guild", value: application.guildId, mono: true },
                { label: "Decision", value: decision },
            ]),
            reviewerMessage
                ? quote(reviewerMessage, { title: "Reviewer note" })
                : null,
            body(
                decision === "Approved"
                    ? enrollment.status === "enrolled"
                        ? "You have been enrolled as trial staff. A leader will reach out with onboarding steps."
                        : "A department leader will follow up with your onboarding steps."
                    : "You can strengthen your application and re-apply in the future.",
            ),
        ],
        footnote: `Application ID: ${applicationId}`,
    });
    runDetachedTask("Failed to deliver staff application decision DM", async () => {
        const delivered = await sendUserDirectMessage({
            userId: application.applicantId,
            components: [applicantCard],
        });
        if (!delivered) return;
        await Prisma.staffApplication.update({
            where: { id: applicationId },
            data: { decisionNotifiedAt: new Date() },
        });
        await recordStaffApplicationEvent({
            applicationId,
            actorId: null,
            type: "notified",
            data: { decision },
        });
    });

    runDetachedTask("Failed to mirror staff application decision", async () => {
        const reviewUrl = buildCareersReviewUrl(
            application.guildId,
            application.departmentKey,
            applicationId,
        );
        const card = buildCard({
            tone: decision === "Approved" ? "success" : "danger",
            title: `Staff application ${decision.toLowerCase()}`,
            blocks: [
                facts([
                    {
                        label: "Applicant",
                        value: `<@${application.applicantId}> (${application.applicantId})`,
                    },
                    { label: "Department", value: departmentLabel },
                    {
                        label: "Reviewer",
                        value: `<@${session.user.id}> (${session.user.id})`,
                    },
                    decision === "Approved" && {
                        label: "Enrollment",
                        value:
                            enrollment.status === "enrolled"
                                ? "auto-enrolled as trial staff"
                                : enrollment.status === "already_staffed"
                                  ? "already holds an active assignment"
                                  : "automatic enrollment failed, enroll manually",
                    },
                ]),
                reviewerMessage
                    ? quote(reviewerMessage, { title: "Reason" })
                    : null,
            ],
            footnote: `Application ID: ${applicationId}`,
            actions: [{ label: "Open in Careers", url: reviewUrl }],
        });
        await sendStaffLog("applications", cardStaffLog(card), {
            sourceGuildId: application.guildId,
        });
    });

    if (decision === "Approved") {
        void recordEngagementEvent({
            source: "WEBSITE",
            targetKey: "staff_application",
            triggerKey: "approved",
            userId: application.applicantId,
            guildId: application.guildId,
            metadata: {
                applicationId,
                department: application.departmentKey,
            },
        }).catch((error) => {
            console.error("Failed to record staff approval engagement event:", error);
        });
    }

    return res.json({
        success: true,
        application: {
            ...updated,
            overallStatus: resolveMarketplaceStatus(updated.status, {
                reviewerId: updated.reviewerId,
            }),
        },
        enrollment,
    });
}
