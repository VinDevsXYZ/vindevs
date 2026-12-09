import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    canManageVinDevsStaff,
} from "@/services/GuildService";
import { Prisma } from "@utils/prisma";
import { fetchDiscordMember } from "@/services/secondProfileService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { broadcastMiddlemanMessage } from "@/services/MiddlemanService/messaging";
import {
    MIDDLEMAN_HOLD_DAYS,
    feeLabelForPercent,
    formatUsd,
    resolveCaseFeePercent,
} from "@/services/MiddlemanService/policy";
import {
    deriveMiddlemanWorkflowPhase,
    MIDDLEMAN_PHASE_LABELS,
    MIDDLEMAN_PHASE_TONES,
} from "@/services/MiddlemanService/flow";
import {
    DealFlowError,
    isDealCase,
    markDealFunded,
    releaseProtectedDeal,
    syncDealStageForLegacyWrite,
} from "@/services/MiddlemanService/dealFlow";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";

const normalizeStatus = (value: unknown) => {
    if (typeof value !== "string") return null;
    const upper = value.toUpperCase();
    switch (upper) {
        case "PENDING":
        case "AWAITING_CONFIRMATION":
        case "COMPLETED":
        case "REFUNDED":
        case "DISPUTED":
        case "SCOPING_PHASE":
        case "VALIDATION_PHASE":
        case "AWAITING_CLIENT_PAYMENT":
        case "RELEASED":
            return upper;
        default:
            return null;
    }
};

const parseUsd = (value: unknown) => {
    if (typeof value === "number") {
        return Number.isFinite(value) ? value : null;
    }
    if (typeof value !== "string") return null;
    const normalized = value
        .trim()
        .replace(/\$/g, "")
        .replace(/,/g, "")
        .replace(/\s+/g, "");
    if (!normalized) return null;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
};

const round2 = (value: number) => Number(value.toFixed(2));

const buildCaseStatePayload = (caseRecord: {
    id: string;
    status: string;
    assignedMiddlemanId: string | null;
    requesterId: string;
    developerId: string;
    clientId: string;
    paymentStatus: string | null;
    paymentMethod: string | null;
    paymentReference: string | null;
    paymentAmountUsd: number | null;
}) => {
    const phase = deriveMiddlemanWorkflowPhase(caseRecord as any);
    return {
        status: caseRecord.status,
        paymentStatus: caseRecord.paymentStatus,
        paymentMethod: caseRecord.paymentMethod,
        paymentReference: caseRecord.paymentReference,
        paymentAmountUsd: caseRecord.paymentAmountUsd,
        phase,
        phaseLabel: MIDDLEMAN_PHASE_LABELS[phase] ?? phase,
        phaseTone: MIDDLEMAN_PHASE_TONES[phase] ?? "info",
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
    };
};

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

    const caseRecord = await Prisma.middlemanCase.findUnique({
        where: { id: caseId },
    });

    if (!caseRecord || isHiddenGuildId(caseRecord.guildId)) {
        return res.status(404).json({
            success: false,
            error: "Case not found.",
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
    const isRequester = caseRecord.requesterId === session.user.id;
    const isClient = caseRecord.clientId === session.user.id;
    const isDeveloper = caseRecord.developerId === session.user.id;
    const canManagePayment = isSuperuser || hasGuildAccess || isAssigned;

    // Legacy cases require a staff activation before payment tooling opens.
    // Protected Deal cases are self-serve (no assigned staff exists), the
    // deal flow gates payments by stage instead.
    if (!caseRecord.assignedMiddlemanId && !isDealCase(caseRecord)) {
        return res.status(409).json({
            success: false,
            error: "This protected deal must be activated before payment details can be updated.",
        });
    }

    const action =
        typeof req.body?.action === "string"
            ? req.body.action.trim().toLowerCase()
            : "";

    if (action === "mark_for_review") {
        if (isDealCase(caseRecord)) {
            return res.status(409).json({
                success: false,
                error: "Protected deal payments are managed automatically. Open a dispute if something looks wrong.",
            });
        }
        const canRequestReview = isRequester || isClient || isDeveloper;
        if (!canRequestReview) {
            return res.status(403).json({
                success: false,
                error: "Only case participants can flag payment details for review.",
            });
        }

        const note =
            typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 800) : "";
        const nextPaymentStatus = (() => {
            const current = String(caseRecord.paymentStatus ?? "")
                .trim()
                .toUpperCase();
            if (
                current === "AWAITING_CLIENT_PAYMENT" ||
                current === "AWAITING_CONFIRMATION"
            ) {
                return "PENDING";
            }
            return caseRecord.paymentStatus ?? "PENDING";
        })();

        const updatedCase = await Prisma.middlemanCase.update({
            where: { id: caseId },
            data: {
                paymentStatus: nextPaymentStatus,
                ...(caseRecord.status === "COMPLETED" ||
                caseRecord.status === "CANCELLED"
                    ? {}
                    : { status: "IN_REVIEW" }),
            },
        });

        const requesterRole = isDeveloper
            ? "DEVELOPER"
            : isClient || isRequester
            ? "CLIENT"
            : "MIDDLEMAN";
        const reviewMessage = [
            `Payment details flagged for review by ${requesterRole.toLowerCase()} (${session.user.id}).`,
            `Current method: ${updatedCase.paymentMethod ?? "Not set"}`,
            `Current reference: ${updatedCase.paymentReference ?? "Not set"}`,
            `Current amount: ${formatUsd(updatedCase.paymentAmountUsd)}`,
            note ? `Reason: ${note}` : "Reason: Payment option needs correction or clarification.",
            "VinDevs will review the gateway setup, revise it if needed, and confirm the next payment step in this room.",
        ].join("\n");

        await Prisma.middlemanMessage.create({
            data: {
                caseId,
                authorId: session.user.id,
                authorRole: requesterRole,
                content: reviewMessage,
            },
        });

        await broadcastMiddlemanMessage({
            caseRecord: updatedCase,
            authorId: session.user.id,
            authorRole: requesterRole,
            content: reviewMessage,
        });

        return res.json({
            success: true,
            reviewRequested: true,
            message: "Payment has been flagged for review.",
            ...buildCaseStatePayload(updatedCase),
        });
    }

    if (!canManagePayment) {
        return res.status(403).json({
            success: false,
            error: "You are not allowed to update payment details for this case.",
        });
    }

    if (action === "confirm_release") {
        // Protected Deal cases release through the shared service (same
        // race-gated transaction the auto-release sweep uses).
        if (isDealCase(caseRecord)) {
            try {
                const result = await releaseProtectedDeal(caseRecord.id, {
                    actorId: session.user.id,
                    source: "staff",
                });
                return res.json({
                    success: true,
                    releaseStatus: "RELEASED",
                    developerCreditUsd: result.developerCreditUsd,
                    platformFeeUsd: result.platformFeeUsd,
                    totalChargeUsd: result.totalChargeUsd,
                    ...buildCaseStatePayload(result.caseRecord),
                });
            } catch (error) {
                if (error instanceof DealFlowError) {
                    return res
                        .status(error.status)
                        .json({ success: false, error: error.message });
                }
                throw error;
            }
        }
        const normalizedPaymentStatus = String(caseRecord.paymentStatus ?? "")
            .trim()
            .toUpperCase();
        if (normalizedPaymentStatus === "RELEASED") {
            return res.status(409).json({
                success: false,
                error: "Developer balance has already been released for this case.",
            });
        }
        if (
            normalizedPaymentStatus !== "COMPLETED" &&
            normalizedPaymentStatus !== "PAYMENT_COMPLETED"
        ) {
            return res.status(409).json({
                success: false,
                error: "Payment must be completed before confirming developer balance release.",
            });
        }
        if (
            !caseRecord.paymentAmountUsd ||
            !Number.isFinite(caseRecord.paymentAmountUsd) ||
            caseRecord.paymentAmountUsd <= 0
        ) {
            return res.status(400).json({
                success: false,
                error: "Set a valid paid amount before confirming release.",
            });
        }
        // Back out the base from a fee-inclusive legacy total at the rate THIS
        // case carries, not the self-serve constant: on a managed case the wrong
        // divisor over-credits the developer.
        const totalChargeUsd = round2(caseRecord.paymentAmountUsd);
        const estimatedBaseUsd = round2(
            totalChargeUsd / (1 + resolveCaseFeePercent(caseRecord) / 100)
        );
        const feeUsd = round2(totalChargeUsd - estimatedBaseUsd);
        const developerCreditUsd = round2(totalChargeUsd - feeUsd);

        const txResult = await Prisma.$transaction(async (tx) => {
            const gate = await tx.middlemanCase.updateMany({
                where: {
                    id: caseId,
                    NOT: { paymentStatus: "RELEASED" },
                },
                data: {
                    paymentStatus: "RELEASED",
                    status: "COMPLETED",
                },
            });

            if (!gate.count) {
                throw new Error("This case has already been released.");
            }

            await tx.userProfile.update({
                where: { discordId: caseRecord.developerId },
                data: {
                    assetBalanceUsd: {
                        increment: developerCreditUsd,
                    },
                },
            });

            const updatedCase = await tx.middlemanCase.findUnique({
                where: { id: caseId },
            });
            return updatedCase;
        });

        const releaseLines = [
            `Developer balance release confirmed (${session.user.id}).`,
            `Total client charge: ${formatUsd(totalChargeUsd)}`,
            `${feeLabelForPercent(resolveCaseFeePercent(caseRecord))} retained (${resolveCaseFeePercent(caseRecord)}%): ${formatUsd(feeUsd)}`,
            `Developer credited: ${formatUsd(developerCreditUsd)}`,
            `Policy reminder: payout remains covered by ${MIDDLEMAN_HOLD_DAYS}-day dispute/refund window.`,
        ].join("\n");

        await Prisma.middlemanMessage.create({
            data: {
                caseId,
                authorId: session.user.id,
                authorRole: "MIDDLEMAN",
                content: releaseLines,
            },
        });

        if (txResult) {
            await broadcastMiddlemanMessage({
                caseRecord: txResult,
                authorId: session.user.id,
                authorRole: "MIDDLEMAN",
                content: releaseLines,
            });
        }

        return res.json({
            success: true,
            releaseStatus: "RELEASED",
            developerCreditUsd,
            platformFeeUsd: feeUsd,
            totalChargeUsd,
            ...buildCaseStatePayload(
                txResult ?? {
                    ...caseRecord,
                    paymentStatus: "RELEASED",
                    status: "COMPLETED",
                }
            ),
        });
    }

    const paymentMethod =
        typeof req.body?.paymentMethod === "string"
            ? req.body.paymentMethod.trim()
            : null;
    const paymentStatus = normalizeStatus(req.body?.paymentStatus);
    const paymentReference =
        typeof req.body?.paymentReference === "string"
            ? req.body.paymentReference.trim()
            : null;

    const amountRaw = parseUsd(req.body?.paymentAmountUsd);

    if (!paymentMethod) {
        return res.status(400).json({
            success: false,
            error: "Payment method is required.",
        });
    }

    if (!paymentStatus) {
        return res.status(400).json({
            success: false,
            error: "Payment status is invalid.",
        });
    }
    if (isDealCase(caseRecord) && paymentStatus === "RELEASED") {
        return res.status(409).json({
            success: false,
            error: "Use Confirm Release for protected deals, it credits the developer and archives the deal.",
        });
    }

    const data: Record<string, unknown> = {
        paymentMethod,
        paymentStatus,
        paymentReference: paymentReference ? paymentReference : null,
        // Keep dealStage aligned when staff apply terminal payment states to a
        // Protected Deal case (refund/dispute resolution).
        ...syncDealStageForLegacyWrite(caseRecord, { paymentStatus }),
    };

    if (amountRaw !== null && amountRaw >= 0) {
        data.paymentAmountUsd = round2(amountRaw);
    }
    let updated = await Prisma.middlemanCase.update({
        where: { id: caseId },
        data,
    });

    // Staff marking a deal case COMPLETED = off-Stripe funding confirmed.
    // markDealFunded stamps fundedAt AND advances AGREEMENT -> WORKING so the
    // deal never strands at the funding step.
    if (
        isDealCase(caseRecord) &&
        paymentStatus === "COMPLETED" &&
        !caseRecord.fundedAt
    ) {
        await markDealFunded(updated, updated.paymentAmountUsd ?? null).catch(
            (error) => console.error("Failed to mark deal funded:", error)
        );
        updated =
            (await Prisma.middlemanCase.findUnique({ where: { id: caseId } })) ??
            updated;
    }

    const paymentUpdateLines = [
        `Payment update (${session.user.id}).`,
        `Method: ${updated.paymentMethod ?? paymentMethod}`,
        `Status: ${updated.paymentStatus ?? paymentStatus}`,
        `Amount: ${formatUsd(updated.paymentAmountUsd)}`,
        `Policy reminder: ${resolveCaseFeePercent(caseRecord)}% ${feeLabelForPercent(resolveCaseFeePercent(caseRecord))}. Funds are held for ${MIDDLEMAN_HOLD_DAYS} days after delivery approval.`,
        updated.paymentStatus === "DISPUTED"
            ? "Dispute mode active. A scam investigation ticket should be opened or referenced before refund/release decisions."
            : null,
    ]
        .filter(Boolean)
        .join("\n");

    await Prisma.middlemanMessage.create({
        data: {
            caseId,
            authorId: session.user.id,
            authorRole: "MIDDLEMAN",
            content: paymentUpdateLines,
        },
    });

    await broadcastMiddlemanMessage({
        caseRecord: updated,
        authorId: session.user.id,
        authorRole: "MIDDLEMAN",
        content: paymentUpdateLines,
    });

    return res.json({
        success: true,
        message: "Payment details updated.",
        ...buildCaseStatePayload(updated),
    });
}
