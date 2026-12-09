import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { Prisma } from "@utils/prisma";
import {
    createPayPalOrder,
    findPayPalApprovalUrl,
} from "@/services/Payments/paypal";
import { assertOfferSellable } from "@/services/Payments/offerAvailability";
import {
    hasAnyDepartmentOf,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { broadcastMiddlemanMessage } from "@/services/MiddlemanService/messaging";
import { isDealCase } from "@/services/MiddlemanService/dealFlow";
import { encodeMiddlemanMessageContent } from "@/services/MiddlemanService/messagePayload";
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
    // There is no PayPal capture path in this codebase. Creating an order moves
    // the case to awaiting-confirmation and hands the buyer an approval link
    // that can never be captured or fulfilled, the deal then sits looking paid
    // to the buyer and unpaid to everyone else. Better to offer no PayPal option
    // than a dead one.
    const paypalPaused = assertOfferSellable("paypal_order");
    if (paypalPaused) {
        return res.status(paypalPaused.status).json(paypalPaused.body);
    }

    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const { caseId, amountUsd, description } = req.body ?? {};

    if (!caseId || typeof caseId !== "string") {
        return res.status(400).json({
            success: false,
            error: "Missing caseId.",
        });
    }

    const amount = Number(amountUsd);
    if (!Number.isFinite(amount) || amount <= 0) {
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

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const hasScamAccess = hasAnyDepartmentOf(access, [
        "scam_investigation",
        "administration",
    ]);
    const isAssigned = caseRecord.assignedMiddlemanId === session.user.id;

    if (!isSuperuser && !hasScamAccess && !isAssigned) {
        return res.status(403).json({
            success: false,
            error: "You do not have permission to create a payment order for this case.",
        });
    }

    if (!caseRecord.assignedMiddlemanId) {
        return res.status(409).json({
            success: false,
            error: "Case must be claimed before creating PayPal orders.",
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
        const order = await createPayPalOrder({
            amountUsd: totalChargeUsd,
            referenceId: caseRecord.id,
            description,
        });
        const approvalUrl = findPayPalApprovalUrl(order);

        const updatedCase = await Prisma.middlemanCase.update({
            where: { id: caseId },
            data: {
                paymentMethod: "PayPal",
                paymentStatus: "AWAITING_CONFIRMATION",
                paymentReference: order.id,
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
            provider: "PayPal",
            title: "Payment Details",
            subject: paymentSubject,
            actionLabel: "Approve on PayPal",
            actionUrl: approvalUrl ?? null,
            facts: [
                { label: "Method", value: "PayPal Order" },
                { label: "Amount", value: formatUsd(totalChargeUsd) },
                { label: "File received", value: fileStatus },
                { label: "Order ID", value: order.id },
                {
                    label: "Protection fee",
                    value: `${feePercent}% ${feeLabel} included`,
                },
            ],
        };
        const paymentInstruction = [
            paymentCard.title,
            paymentSubject,
            `Method: PayPal Order`,
            `Amount: ${formatUsd(totalChargeUsd)}`,
            `File received: ${fileStatus}`,
            `Order ID: ${order.id}`,
            approvalUrl ? `Approve: ${approvalUrl}` : "Approve: unavailable",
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
            orderId: order.id,
            orderStatus: order.status,
            approveUrl: approvalUrl,
            baseAmountUsd: amount,
            platformFeeUsd,
            totalAmountUsd: totalChargeUsd,
            platformFeePercent: feePercent,
            ...buildCaseStatePayload(updatedCase),
        });
    } catch (error: any) {
        console.error("Failed to create PayPal order:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Failed to create PayPal order.",
        });
    }
}
