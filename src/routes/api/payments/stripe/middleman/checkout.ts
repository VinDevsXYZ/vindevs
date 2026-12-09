import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { Prisma } from "@utils/prisma";
import { createStripeMiddlemanCheckoutSession } from "@/services/Payments/stripe";
import { inspectStoredCaseCheckout } from "@/services/Payments/stripeReturn";
import {
    hasAnyDepartmentOf,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { broadcastMiddlemanMessage } from "@/services/MiddlemanService/messaging";
import { encodeMiddlemanMessageContent } from "@/services/MiddlemanService/messagePayload";
import { isDealCase } from "@/services/MiddlemanService/dealFlow";
import {
    calculateFeeUsdAtPercent,
    calculateTotalChargeUsdAtPercent,
    feeLabelForPercent,
    formatUsd,
    resolveCaseFeePercent,
} from "@/services/MiddlemanService/policy";
import {
    deriveMiddlemanWorkflowPhase,
    MIDDLEMAN_PHASE_LABELS,
    MIDDLEMAN_PHASE_TONES,
} from "@/services/MiddlemanService/flow";
import { recordMarketplaceSignal } from "@/services/MarketplaceSignalService";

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

const normalizeId = (value: unknown) =>
    typeof value === "string" && value.trim().length >= 6 ? value.trim() : null;

const parseUsd = (value: unknown) => {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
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

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const caseId = normalizeId(req.body?.caseId);
    const requestedPayerId = normalizeId(req.body?.payerId);
    const amount = parseUsd(req.body?.amountUsd);
    const description =
        typeof req.body?.description === "string" ? req.body.description : null;

    if (!caseId) {
        return res.status(400).json({
            success: false,
            error: "Missing caseId.",
        });
    }

    if (typeof amount !== "number" || amount <= 0) {
        return res.status(400).json({
            success: false,
            error: "amountUsd must be greater than zero.",
        });
    }

    const [caseRecord, access] = await Promise.all([
        Prisma.middlemanCase.findUnique({
            where: { id: caseId },
        }),
        resolveStaffAccessSnapshot(session.user.id),
    ]);

    if (!caseRecord) {
        return res.status(404).json({
            success: false,
            error: "Case not found.",
        });
    }
    const payerId = requestedPayerId ?? caseRecord.clientId;

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const hasScamAccess = hasAnyDepartmentOf(access, [
        "scam_investigation",
        "administration",
    ]);
    const isAssigned = caseRecord.assignedMiddlemanId === session.user.id;

    if (!isSuperuser && !hasScamAccess && !isAssigned) {
        return res.status(403).json({
            success: false,
            error: "You do not have permission to create a Stripe checkout for this case.",
        });
    }

    if (!caseRecord.assignedMiddlemanId) {
        return res.status(409).json({
            success: false,
            error: "Case must be claimed before creating Stripe checkout.",
        });
    }
    const workflowPhase = deriveMiddlemanWorkflowPhase(caseRecord);
    if (workflowPhase === "CANCELLED") {
        return res.status(409).json({
            success: false,
            error: "Cannot generate checkout for a cancelled case.",
        });
    }
    if (workflowPhase === "RELEASE_CONFIRMED" || workflowPhase === "COMPLETED") {
        return res.status(409).json({
            success: false,
            error: "Checkout is already completed for this case.",
        });
    }
    if (workflowPhase !== "AWAITING_CLIENT_PAYMENT") {
        return res.status(409).json({
            success: false,
            error: `Case is currently in ${MIDDLEMAN_PHASE_LABELS[workflowPhase]}. Move to Awaiting client payment before generating checkout.`,
        });
    }

    const allowedPayers = new Set([
        caseRecord.requesterId,
        caseRecord.developerId,
        caseRecord.clientId,
    ]);
    if (!allowedPayers.has(payerId)) {
        return res.status(400).json({
            success: false,
            error: "Payer must be a case participant.",
        });
    }

    try {
        // Managed VinDevs Teams projects were quoted at the managed rate before
        // the buyer accepted, so they are charged at it. Read off the loaded
        // record and defaulted in memory, never filtered on (VinDB
        // nullable-equality gotcha).
        const feePercent = resolveCaseFeePercent(caseRecord);
        const feeLabel = feeLabelForPercent(feePercent);
        const platformFeeUsd = calculateFeeUsdAtPercent(amount, feePercent);
        const totalChargeUsd = calculateTotalChargeUsdAtPercent(
            amount,
            feePercent
        );

        // Before minting a payable link, reconcile the last one. Fulfillment
        // failures (a dead webhook, a buyer who closed the tab) leave a case
        // reading "awaiting payment" while Stripe has already taken the money,
        // and the natural staff response, "generate another link", is exactly
        // how one case collected two charges for the same $30. Ask Stripe.
        const stored = await inspectStoredCaseCheckout({
            storedReference: caseRecord.paymentReference,
            expectedTotalUsd: totalChargeUsd,
        });
        if (stored.outcome === "already_paid") {
            const refreshedCase = await Prisma.middlemanCase.findUnique({
                where: { id: caseId },
            });
            return res.status(409).json({
                success: false,
                error: "This case has already been paid. The existing payment was reconciled instead of creating a second checkout.",
                sessionId: stored.sessionId,
                fulfillment: stored.fulfillment,
                ...(refreshedCase ? buildCaseStatePayload(refreshedCase) : {}),
            });
        }
        if (stored.outcome === "reusable") {
            return res.json({
                success: true,
                reused: true,
                url: stored.url,
                sessionId: stored.sessionId,
                baseAmountUsd: amount,
                platformFeeUsd,
                totalAmountUsd: totalChargeUsd,
                platformFeePercent: feePercent,
                ...buildCaseStatePayload(caseRecord),
            });
        }

        const sessionData = await createStripeMiddlemanCheckoutSession({
            userId: payerId,
            caseId: caseRecord.id,
            amountUsd: totalChargeUsd,
            baseAmountUsd: amount,
            platformFeeUsd,
            description:
                description ?? `Includes ${feePercent}% ${feeLabel}.`,
        });
        const linkedPostMessage = await Prisma.middlemanMessage.findFirst({
            where: {
                caseId: caseRecord.id,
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
                signalType: "CHECKOUT_STARTED",
                actorId: payerId,
                metadata: {
                    caseId: caseRecord.id,
                    baseAmountUsd: amount,
                    totalAmountUsd: totalChargeUsd,
                },
            }).catch((error) =>
                console.error("Failed to record checkout-started signal:", error)
            );
        }

        const updatedCase = await Prisma.middlemanCase.update({
            where: { id: caseId },
            data: {
                paymentMethod: "Stripe",
                paymentStatus: "AWAITING_CONFIRMATION",
                paymentReference: sessionData.id,
                // Deal cases keep the agreed BASE budget on the case; legacy
                // cases record the fee-inclusive client charge as before. Writing
                // the total here would make releaseProtectedDeal, which reads
                // paymentAmountUsd as the BASE for a deal case, credit the fee
                // to the developer too. Same rule as stripe-link.ts.
                paymentAmountUsd: isDealCase(caseRecord) ? amount : totalChargeUsd,
                status: "IN_REVIEW",
            },
        });

        const fileCount = await Prisma.middlemanFile.count({
            where: { caseId },
        });
        const paymentSubject = description?.trim()
            ? `Payment for ${description.trim()}`
            : "Payment for protected deal";
        const fileStatus =
            fileCount > 0
                ? `Yes • ${fileCount} file${fileCount === 1 ? "" : "s"}`
                : "Awaiting delivery file";
        const paymentCard = {
            provider: "Stripe",
            title: "Payment Details",
            subject: paymentSubject,
            actionLabel: "Pay with Stripe",
            actionUrl: sessionData.url,
            facts: [
                { label: "Method", value: "Stripe Checkout" },
                { label: "Amount", value: formatUsd(totalChargeUsd) },
                { label: "File received", value: fileStatus },
                { label: "Reference", value: sessionData.id },
                { label: "Expected payer", value: payerId },
            ],
        };
        const paymentInstruction = [
            paymentCard.title,
            paymentSubject,
            `Method: Stripe Checkout`,
            `Amount: ${formatUsd(totalChargeUsd)}`,
            `File received: ${fileStatus}`,
            `Reference: ${sessionData.id}`,
            `Expected payer: ${payerId}`,
            `Pay: ${sessionData.url}`,
        ].join("\n");
        const storedContent = encodeMiddlemanMessageContent({
            paymentCard,
        });

        await Prisma.middlemanMessage.create({
            data: {
                caseId,
                authorId: session.user.id,
                authorRole: "MIDDLEMAN",
                content: storedContent,
            },
        });

        await broadcastMiddlemanMessage({
            caseRecord: updatedCase,
            authorId: session.user.id,
            authorRole: "MIDDLEMAN",
            content: paymentInstruction,
        });

        return res.json({
            success: true,
            url: sessionData.url,
            sessionId: sessionData.id,
            baseAmountUsd: amount,
            platformFeeUsd,
            totalAmountUsd: totalChargeUsd,
            platformFeePercent: feePercent,
            ...buildCaseStatePayload(updatedCase),
        });
    } catch (error: any) {
        console.error("Failed to create Stripe middleman checkout:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Failed to create Stripe checkout.",
        });
    }
}
