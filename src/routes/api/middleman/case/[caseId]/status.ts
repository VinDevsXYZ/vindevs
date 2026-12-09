import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    canManageVinDevsStaff,
    getGuildById,
} from "@/services/GuildService";
import { Prisma } from "@utils/prisma";
import {
    buildStandardDmEmbed,
    sendUserDirectMessage,
} from "@/services/MessagingService";
import { broadcastMiddlemanMessage } from "@/services/MiddlemanService/messaging";
import { fetchDiscordMember } from "@/services/secondProfileService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { MIDDLEMAN_HOLD_DAYS } from "@/services/MiddlemanService/policy";
import {
    isDealCase,
    syncDealStageForLegacyWrite,
} from "@/services/MiddlemanService/dealFlow";
import {
    deriveMiddlemanWorkflowPhase,
    mapPhaseToCaseUpdates,
    MIDDLEMAN_PHASE_LABELS,
    MIDDLEMAN_PHASE_TONES,
    parseMiddlemanWorkflowPhase,
} from "@/services/MiddlemanService/flow";
import Configuration from "@/Configuration";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import { recordMarketplaceSignal } from "@/services/MarketplaceSignalService";

const STATUS_LABELS: Record<string, string> = {
    PENDING_MIDDLEMAN: "Awaiting Review",
    IN_REVIEW: "In Review",
    COMPLETED: "Completed",
    CANCELLED: "Cancelled",
};

const ALLOWED_STATUSES = new Set([
    "PENDING_MIDDLEMAN",
    "IN_REVIEW",
    "COMPLETED",
    "CANCELLED",
]);

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const caseId = req.params.caseId;
    if (!caseId) {
        return res.status(400).json({
            success: false,
            error: "Missing caseId.",
        });
    }

    const { status, phase } = req.body ?? {};
    const normalizedStatus =
        typeof status === "string" && ALLOWED_STATUSES.has(status) ? status : null;
    const normalizedPhase = parseMiddlemanWorkflowPhase(phase);

    if (!normalizedStatus && !normalizedPhase) {
        return res.status(400).json({
            success: false,
            error: "Invalid status or phase update.",
        });
    }
    if (normalizedPhase === "RELEASE_CONFIRMED") {
        return res.status(409).json({
            success: false,
            error: "Use payment release confirmation to finalize payout and mark release.",
        });
    }

    const caseRecord = await Prisma.middlemanCase.findUnique({
        where: { id: caseId },
    });

    if (!caseRecord || isHiddenGuildId(caseRecord.guildId)) {
        return res.status(404).json({
            success: false,
            error: "Case not found.",
        });
    }
    if (
        normalizedStatus === "COMPLETED" &&
        String(caseRecord.paymentStatus ?? "").toUpperCase() !== "RELEASED"
    ) {
        return res.status(409).json({
            success: false,
            error: "Confirm developer balance release before marking case completed.",
        });
    }

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const member = await fetchDiscordMember(session.user.id, caseRecord.guildId);
    const memberRoleIds = member
        ? member.roles.cache.map((role) => role.id)
        : [];
    const access = await resolveStaffAccessSnapshot(session.user.id, {
        guildId: caseRecord.guildId,
        memberRoleIds,
    });
    const hasGuildAccess =
        hasDepartment(access, "scam_investigation") ||
        hasDepartment(access, "administration");
    const isAssigned = caseRecord.assignedMiddlemanId === session.user.id;

    if (!isSuperuser && !hasGuildAccess && !isAssigned) {
        return res.status(403).json({
            success: false,
            error: "You are not allowed to update this case.",
        });
    }

    const currentPhase = deriveMiddlemanWorkflowPhase(caseRecord);
    if (
        (!normalizedPhase || normalizedPhase === currentPhase) &&
        (!normalizedStatus || normalizedStatus === caseRecord.status)
    ) {
        return res.json({
            success: true,
            status: caseRecord.status,
            phase: currentPhase,
            phaseLabel: MIDDLEMAN_PHASE_LABELS[currentPhase] ?? currentPhase,
            phaseTone: MIDDLEMAN_PHASE_TONES[currentPhase] ?? "info",
            case: {
                id: caseRecord.id,
                assignedMiddlemanId: caseRecord.assignedMiddlemanId,
                requesterId: caseRecord.requesterId,
                developerId: caseRecord.developerId,
                clientId: caseRecord.clientId,
                paymentStatus: caseRecord.paymentStatus,
                paymentMethod: caseRecord.paymentMethod,
                paymentReference: caseRecord.paymentReference,
                paymentAmountUsd: caseRecord.paymentAmountUsd,
            },
        });
    }

    const nextPhase = normalizedPhase ?? currentPhase;
    const phaseUpdates = mapPhaseToCaseUpdates(nextPhase);
    const nextStatus = normalizedStatus ?? phaseUpdates.status;
    const nextPaymentStatus = phaseUpdates.paymentStatus;
    const nextStatusLabel = STATUS_LABELS[nextStatus] ?? nextStatus;
    const nextPhaseLabel = MIDDLEMAN_PHASE_LABELS[nextPhase] ?? nextPhase;
    // Deal-flow cases are self-managed: don't silently install the acting
    // staff member as the assigned reviewer (that flips access semantics
    // mid-deal); staff attach explicitly via disputes when needed.
    const shouldAutoAssign =
        !caseRecord.assignedMiddlemanId &&
        !isDealCase(caseRecord) &&
        (nextStatus === "IN_REVIEW" || nextPhase !== "PENDING_MIDDLEMAN");

    const updated = await Prisma.middlemanCase.update({
        where: { id: caseId },
        data: {
            status: nextStatus as any,
            paymentStatus: nextPaymentStatus,
            ...(shouldAutoAssign ? { assignedMiddlemanId: session.user.id } : {}),
            // Keep dealStage aligned with terminal staff writes so the deal UI
            // never shows "Working" on a cancelled/refunded/completed deal.
            ...syncDealStageForLegacyWrite(caseRecord, {
                status: nextStatus,
                paymentStatus: nextPaymentStatus,
            }),
        },
    });

    const statusFlowLine =
        nextStatus === "COMPLETED"
            ? `Delivery marked completed. Funds remain held for ${MIDDLEMAN_HOLD_DAYS} days unless a dispute/refund is approved.`
            : nextStatus === "CANCELLED"
            ? "Case cancelled. If funds were paid, dispute staff will confirm refund resolution in-thread."
            : nextPhase === "VALIDATION_PHASE"
            ? "Validation phase active. Developer should attach delivery media/files for review."
            : nextPhase === "AWAITING_CLIENT_PAYMENT"
            ? "Client payment phase active. Share protected checkout link and wait for confirmation."
            : nextPhase === "PAYMENT_COMPLETED"
            ? "Payment confirmed. VinDevs will verify delivery and release the developer balance."
            : nextPhase === "RELEASE_CONFIRMED"
            ? "Release confirmed. Case can now be safely completed."
            : "Deal status updated.";

    const statusMessageContent = [
        `Case status changed to ${nextStatusLabel}.`,
        `Workflow phase: ${nextPhaseLabel}.`,
        `Updated by: ${session.user.username} (${session.user.id})`,
        statusFlowLine,
    ].join("\n");

    await Prisma.middlemanMessage.create({
        data: {
            caseId,
            authorId: session.user.id,
            authorRole: "MIDDLEMAN",
            content: statusMessageContent,
        },
    });

    await broadcastMiddlemanMessage({
        caseRecord: updated,
        authorId: session.user.id,
        authorRole: "MIDDLEMAN",
        content: statusMessageContent,
    });

    if (nextStatus === "COMPLETED") {
        const linkedPostMessage = await Prisma.middlemanMessage.findFirst({
            where: {
                caseId,
                content: { contains: "Linked from listing:" },
            },
            orderBy: { createdAt: "asc" },
            select: { content: true },
        });
        const linkedPostId =
            linkedPostMessage?.content.match(/\(([A-Za-z0-9_-]{6,})\)/)?.[1] ??
            null;
        if (linkedPostId) {
            await recordMarketplaceSignal({
                postId: linkedPostId,
                signalType: "DEAL_COMPLETED",
                actorId: session.user.id,
                metadata: { caseId, source: "middleman_status" },
            }).catch((error) =>
                console.error("Failed to record completed deal signal:", error)
            );
            await recordMarketplaceSignal({
                postId: linkedPostId,
                signalType: "REWARD_SHOWN",
                actorId: session.user.id,
                metadata: {
                    caseId,
                    reward: "deal_completed",
                    source: "middleman_status",
                },
            }).catch((error) =>
                console.error("Failed to record reward-shown signal:", error)
            );
        }
    }

    try {
        const guild = await getGuildById(caseRecord.guildId);
        const guildLabel = guild?.name ?? caseRecord.guildId;
        const conversationUrl = `${Configuration.webApp.baseUrl.replace(
            /\/+$/,
            ""
        )}/middleman/${caseRecord.id}`;
        const embed = buildStandardDmEmbed({
            title: `Case ${caseRecord.id.slice(0, 8)} Status Update`,
            lines: [
                `**New status:** ${nextStatusLabel}`,
                `**Workflow phase:** ${nextPhaseLabel}`,
                `**Updated by:** ${session.user.username} (${session.user.id})`,
                `**Guild:** ${guildLabel}`,
                "",
                "Open the deal room for the next required action.",
            ],
            footer: [
                `Case ID: ${caseRecord.id}`,
                "Reply to this DM to keep everyone in sync.",
            ],
        });
        const components: Array<Record<string, unknown>> = [
            {
                type: 1,
                components: [
                    {
                        type: 2,
                        style: 5,
                        label: "Open Deal Room",
                        url: conversationUrl,
                    },
                ],
            },
        ];

        await Promise.all([
            sendUserDirectMessage({
                userId: caseRecord.developerId,
                embed,
                components,
            }).catch((error) =>
                console.error("Failed to notify developer of status update:", error)
            ),
            sendUserDirectMessage({
                userId: caseRecord.clientId,
                embed,
                components,
            }).catch((error) =>
                console.error("Failed to notify client of status update:", error)
            ),
        ]);

        if (updated.assignedMiddlemanId) {
            await sendUserDirectMessage({
                userId: updated.assignedMiddlemanId,
                embed,
                components,
            }).catch((error) =>
                console.error(
                    "Failed to notify assigned middleman of status update:",
                    error
                )
            );
        }
    } catch (error) {
        console.error("Failed to broadcast middleman status update:", error);
    }

    return res.json({
        success: true,
        status: nextStatus,
        paymentStatus: nextPaymentStatus,
        phase: nextPhase,
        phaseLabel: nextPhaseLabel,
        phaseTone: MIDDLEMAN_PHASE_TONES[nextPhase] ?? "info",
        case: {
            id: updated.id,
            assignedMiddlemanId: updated.assignedMiddlemanId,
            requesterId: updated.requesterId,
            developerId: updated.developerId,
            clientId: updated.clientId,
            paymentStatus: updated.paymentStatus,
            paymentMethod: updated.paymentMethod,
            paymentReference: updated.paymentReference,
            paymentAmountUsd: updated.paymentAmountUsd,
        },
    });
}
