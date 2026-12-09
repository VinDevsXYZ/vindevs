export const MARKETPLACE_STATUSES = [
    "Pending",
    "Under Review",
    "Approved",
    "Rejected",
    "Archived",
] as const;

export type MarketplaceStatus = (typeof MARKETPLACE_STATUSES)[number];

type MarketplaceStatusContext = {
    reviewerId?: string | null;
    reviewStarted?: boolean;
};

const normalizeStatusKey = (value: unknown) =>
    String(value ?? "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "");

const APPROVED_STATUSES = new Set([
    "approved",
    "accepted",
    "active",
    "completed",
    "complete",
    "live",
    "published",
    "released",
    "verified",
]);

const REJECTED_STATUSES = new Set([
    "rejected",
    "denied",
    "declined",
    "failed",
    "requireschanges",
    "revisionsrequired",
    "revisionrequested",
    "changesrequested",
    "needschanges",
]);

const ARCHIVED_STATUSES = new Set([
    "archived",
    "cancelled",
    "canceled",
    "closed",
    "deleted",
    "expired",
    "hidden",
    "inactive",
    "removed",
    "revoked",
    "suspended",
]);

const UNDER_REVIEW_STATUSES = new Set([
    "inreview",
    "marketplacereview",
    "pendingreview",
    "reviewing",
    "underreview",
]);

export const formatMarketplaceWorkflowStatus = (value: unknown) => {
    const status = String(value ?? "Pending").trim() || "Pending";
    return status
        .replace(/_/g, " ")
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/\s+/g, " ")
        .toLowerCase()
        .replace(/\b\w/g, (character) => character.toUpperCase());
};

export const resolveMarketplaceStatus = (
    value: unknown,
    context: MarketplaceStatusContext = {}
): MarketplaceStatus => {
    const status = normalizeStatusKey(value);

    if (APPROVED_STATUSES.has(status)) return "Approved";
    if (REJECTED_STATUSES.has(status)) return "Rejected";
    if (ARCHIVED_STATUSES.has(status)) return "Archived";
    if (
        UNDER_REVIEW_STATUSES.has(status) ||
        context.reviewStarted ||
        Boolean(context.reviewerId)
    ) {
        return "Under Review";
    }
    return "Pending";
};

export const getMarketplaceStatusGuidance = (
    status: MarketplaceStatus,
    workflowStatus?: unknown
) => {
    const workflowKey = normalizeStatusKey(workflowStatus);
    const revisionsRequested =
        workflowKey === "requireschanges" ||
        workflowKey === "revisionsrequired" ||
        workflowKey === "revisionrequested" ||
        workflowKey === "changesrequested" ||
        workflowKey === "needschanges";

    switch (status) {
        case "Under Review":
            return {
                nextStep: "No action is required while the review team checks it.",
                expectedWait: "Usually within 1-2 days",
            };
        case "Approved":
            return {
                nextStep: "The submission is approved and ready for its active workflow.",
                expectedWait: "Complete",
            };
        case "Rejected":
            return {
                nextStep: revisionsRequested
                    ? "Update the submission using the reviewer notes, then resubmit it."
                    : "Review the decision and any reviewer notes.",
                expectedWait: "Complete",
            };
        case "Archived":
            return {
                nextStep: "This submission is no longer active.",
                expectedWait: "Complete",
            };
        case "Pending":
        default:
            return {
                nextStep: "No action is required until review begins.",
                expectedWait: "Awaiting review",
            };
    }
};

export const summarizeMarketplaceStatuses = (
    statuses: Iterable<MarketplaceStatus>
): Record<MarketplaceStatus, number> => {
    const summary = Object.fromEntries(
        MARKETPLACE_STATUSES.map((status) => [status, 0])
    ) as Record<MarketplaceStatus, number>;

    for (const status of statuses) {
        summary[status] += 1;
    }
    return summary;
};
