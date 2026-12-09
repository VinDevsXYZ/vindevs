import type { MiddlemanCase } from "@/../generated/prisma";

export type MiddlemanWorkflowPhase =
    | "PENDING_MIDDLEMAN"
    | "OFFER_PENDING"
    | "AGREEMENT_PENDING"
    | "SCOPING_PHASE"
    | "VALIDATION_PHASE"
    | "AWAITING_CLIENT_PAYMENT"
    | "PAYMENT_COMPLETED"
    | "RELEASE_CONFIRMED"
    | "DISPUTED"
    | "REFUNDED"
    | "COMPLETED"
    | "CANCELLED";

export const MIDDLEMAN_PHASE_LABELS: Record<MiddlemanWorkflowPhase, string> = {
    PENDING_MIDDLEMAN: "Draft",
    OFFER_PENDING: "Offer sent",
    AGREEMENT_PENDING: "Agreement pending",
    SCOPING_PHASE: "Contract active",
    VALIDATION_PHASE: "Work in progress",
    AWAITING_CLIENT_PAYMENT: "Awaiting client payment",
    PAYMENT_COMPLETED: "Payment completed",
    RELEASE_CONFIRMED: "Released",
    DISPUTED: "Disputed",
    REFUNDED: "Refunded",
    COMPLETED: "Completed",
    CANCELLED: "Cancelled",
};

export const MIDDLEMAN_PHASE_TONES: Record<MiddlemanWorkflowPhase, string> = {
    PENDING_MIDDLEMAN: "info",
    OFFER_PENDING: "info",
    AGREEMENT_PENDING: "info",
    SCOPING_PHASE: "warning",
    VALIDATION_PHASE: "warning",
    AWAITING_CLIENT_PAYMENT: "warning",
    PAYMENT_COMPLETED: "success",
    RELEASE_CONFIRMED: "success",
    DISPUTED: "danger",
    REFUNDED: "danger",
    COMPLETED: "success",
    CANCELLED: "danger",
};

const normalizePhaseInput = (value: string) =>
    value
        .trim()
        .toUpperCase()
        .replace(/\s+/g, "_")
        .replace(/-/g, "_");

const PHASE_ALIASES: Record<string, MiddlemanWorkflowPhase> = {
    PENDING: "PENDING_MIDDLEMAN",
    PENDING_MIDDLEMAN: "PENDING_MIDDLEMAN",
    OFFER_PENDING: "OFFER_PENDING",
    AGREEMENT_PENDING: "AGREEMENT_PENDING",
    SCOPING: "SCOPING_PHASE",
    SCOPING_PHASE: "SCOPING_PHASE",
    VALIDATION: "VALIDATION_PHASE",
    VALIDATION_PHASE: "VALIDATION_PHASE",
    AWAITING_PAYMENT: "AWAITING_CLIENT_PAYMENT",
    AWAITING_CLIENT_PAYMENT: "AWAITING_CLIENT_PAYMENT",
    PAYMENT_PENDING: "AWAITING_CLIENT_PAYMENT",
    PAYMENT_COMPLETED: "PAYMENT_COMPLETED",
    COMPLETED_PAYMENT: "PAYMENT_COMPLETED",
    RELEASE_CONFIRMED: "RELEASE_CONFIRMED",
    RELEASED: "RELEASE_CONFIRMED",
    DISPUTED: "DISPUTED",
    REFUNDED: "REFUNDED",
    COMPLETED: "COMPLETED",
    CANCELLED: "CANCELLED",
};

export const parseMiddlemanWorkflowPhase = (
    value: unknown
): MiddlemanWorkflowPhase | null => {
    if (typeof value !== "string" || !value.trim()) return null;
    return PHASE_ALIASES[normalizePhaseInput(value)] ?? null;
};

export const deriveMiddlemanWorkflowPhase = (
    caseRecord: Pick<MiddlemanCase, "status" | "paymentStatus">
): MiddlemanWorkflowPhase => {
    const rawPayment = String(caseRecord.paymentStatus ?? "")
        .trim()
        .toUpperCase();

    if (caseRecord.status === "CANCELLED") return "CANCELLED";
    if (caseRecord.status === "COMPLETED") {
        if (rawPayment === "RELEASED") return "RELEASE_CONFIRMED";
        return "COMPLETED";
    }
    if (caseRecord.status === "PENDING_MIDDLEMAN") return "PENDING_MIDDLEMAN";

    const normalized = parseMiddlemanWorkflowPhase(rawPayment);
    if (normalized) {
        if (normalized === "PENDING_MIDDLEMAN") return "SCOPING_PHASE";
        if (normalized === "COMPLETED") return "PAYMENT_COMPLETED";
        if (normalized === "CANCELLED") return "CANCELLED";
        return normalized;
    }

    if (rawPayment === "AWAITING_CONFIRMATION") return "AWAITING_CLIENT_PAYMENT";
    if (rawPayment === "PENDING") return "SCOPING_PHASE";
    if (rawPayment === "COMPLETED") return "PAYMENT_COMPLETED";
    if (rawPayment === "REFUNDED") return "REFUNDED";
    if (rawPayment === "DISPUTED") return "DISPUTED";

    return "SCOPING_PHASE";
};

export const mapPhaseToCaseUpdates = (phase: MiddlemanWorkflowPhase) => {
    switch (phase) {
        case "PENDING_MIDDLEMAN":
            return {
                status: "PENDING_MIDDLEMAN" as const,
                paymentStatus: "PENDING",
            };
        case "OFFER_PENDING":
            return {
                status: "IN_REVIEW" as const,
                paymentStatus: "OFFER_PENDING",
            };
        case "AGREEMENT_PENDING":
            return {
                status: "IN_REVIEW" as const,
                paymentStatus: "AGREEMENT_PENDING",
            };
        case "SCOPING_PHASE":
            return {
                status: "IN_REVIEW" as const,
                paymentStatus: "PENDING",
            };
        case "VALIDATION_PHASE":
            return {
                status: "IN_REVIEW" as const,
                paymentStatus: "VALIDATION_PHASE",
            };
        case "AWAITING_CLIENT_PAYMENT":
            return {
                status: "IN_REVIEW" as const,
                paymentStatus: "AWAITING_CLIENT_PAYMENT",
            };
        case "PAYMENT_COMPLETED":
            return {
                status: "IN_REVIEW" as const,
                paymentStatus: "COMPLETED",
            };
        case "RELEASE_CONFIRMED":
            return {
                status: "COMPLETED" as const,
                paymentStatus: "RELEASED",
            };
        case "DISPUTED":
            return {
                status: "IN_REVIEW" as const,
                paymentStatus: "DISPUTED",
            };
        case "REFUNDED":
            return {
                status: "CANCELLED" as const,
                paymentStatus: "REFUNDED",
            };
        case "COMPLETED":
            return {
                status: "COMPLETED" as const,
                paymentStatus: "RELEASED",
            };
        case "CANCELLED":
            return {
                status: "CANCELLED" as const,
                paymentStatus: "REFUNDED",
            };
        default:
            return {
                status: "IN_REVIEW" as const,
                paymentStatus: "PENDING",
            };
    }
};
