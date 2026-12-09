import { Prisma } from "@utils/prisma";

export type MiddlemanMilestoneStatus =
    | "PENDING"
    | "FUNDED"
    | "SUBMITTED"
    | "IN_REVIEW"
    | "RELEASED"
    | "CANCELLED";

export const MILESTONE_STATUS_LABELS: Record<MiddlemanMilestoneStatus, string> = {
    PENDING: "Pending",
    FUNDED: "Funded",
    SUBMITTED: "Submitted",
    IN_REVIEW: "In review",
    RELEASED: "Released",
    CANCELLED: "Cancelled",
};

// Forward-only escrow flow. Any active milestone can also be cancelled.
const MILESTONE_FLOW: Record<MiddlemanMilestoneStatus, MiddlemanMilestoneStatus[]> = {
    PENDING: ["FUNDED", "CANCELLED"],
    FUNDED: ["SUBMITTED", "CANCELLED"],
    SUBMITTED: ["IN_REVIEW", "CANCELLED"],
    IN_REVIEW: ["RELEASED", "SUBMITTED", "CANCELLED"],
    RELEASED: [],
    CANCELLED: [],
};

const STATUS_TIMESTAMP: Partial<
    Record<MiddlemanMilestoneStatus, "fundedAt" | "submittedAt" | "reviewedAt" | "releasedAt">
> = {
    FUNDED: "fundedAt",
    SUBMITTED: "submittedAt",
    IN_REVIEW: "reviewedAt",
    RELEASED: "releasedAt",
};

export const canTransitionMilestone = (
    from: MiddlemanMilestoneStatus,
    to: MiddlemanMilestoneStatus
) => MILESTONE_FLOW[from]?.includes(to) ?? false;

export const listMilestones = (caseId: string) =>
    Prisma.middlemanMilestone.findMany({
        where: { caseId },
        orderBy: { orderIndex: "asc" },
    });

export type MiddlemanReviewOutcome = "approved" | "needs_work";

/** Normalize a submitted delivery link to a safe absolute http(s) URL. */
const cleanSubmissionUrl = (value: unknown) => {
    const raw = typeof value === "string" ? value.trim().slice(0, 500) : "";
    if (!raw) return null;
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
        const parsed = new URL(withScheme);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
        return parsed.toString();
    } catch {
        return null;
    }
};

export const createMilestone = async (
    caseId: string,
    input: {
        title: string;
        description?: string | null;
        amountUsd?: number | null;
        amountRobux?: number | null;
        dueAt?: Date | null;
        isFinalDelivery?: boolean;
    }
) => {
    const last = await Prisma.middlemanMilestone.findFirst({
        where: { caseId },
        orderBy: { orderIndex: "desc" },
        select: { orderIndex: true },
    });
    return Prisma.middlemanMilestone.create({
        data: {
            caseId,
            orderIndex: (last?.orderIndex ?? -1) + 1,
            title: input.title.trim().slice(0, 160),
            description: input.description?.trim().slice(0, 2000) || null,
            amountUsd:
                typeof input.amountUsd === "number" && Number.isFinite(input.amountUsd)
                    ? input.amountUsd
                    : null,
            amountRobux:
                typeof input.amountRobux === "number" && Number.isFinite(input.amountRobux)
                    ? Math.round(input.amountRobux)
                    : null,
            dueAt: input.dueAt ?? null,
            isFinalDelivery: Boolean(input.isFinalDelivery),
        },
    });
};

/**
 * Developer hands a funded milestone over for client review, with an optional
 * note and delivery link. Resets any previous review verdict so the card shows
 * a clean "waiting on client" state after a resubmission.
 */
export const submitMilestoneForReview = async (
    milestoneId: string,
    caseId: string,
    input: { note?: string | null; url?: string | null }
) => {
    const milestone = await Prisma.middlemanMilestone.findFirst({
        where: { id: milestoneId, caseId },
    });
    if (!milestone) {
        return { ok: false as const, error: "Milestone not found." };
    }
    const status = milestone.status as MiddlemanMilestoneStatus;
    if (status !== "FUNDED") {
        return {
            ok: false as const,
            error: `Only funded milestones can be submitted for review (this one is ${MILESTONE_STATUS_LABELS[status] ?? status}).`,
        };
    }
    const updated = await Prisma.middlemanMilestone.update({
        where: { id: milestoneId },
        data: {
            status: "SUBMITTED",
            submittedAt: new Date(),
            submissionNote: input.note?.trim().slice(0, 2000) || null,
            submissionUrl: cleanSubmissionUrl(input.url),
            reviewOutcome: null,
            reviewComment: null,
        },
    });
    return { ok: true as const, milestone: updated };
};

/**
 * Client verdict on a submitted milestone. Approving releases the escrowed
 * milestone in one step; "needs work" sends it back to FUNDED with the review
 * comment pinned to the card so the developer can resubmit.
 */
export const reviewMilestone = async (
    milestoneId: string,
    caseId: string,
    input: { outcome: MiddlemanReviewOutcome; comment?: string | null }
) => {
    const milestone = await Prisma.middlemanMilestone.findFirst({
        where: { id: milestoneId, caseId },
    });
    if (!milestone) {
        return { ok: false as const, error: "Milestone not found." };
    }
    const status = milestone.status as MiddlemanMilestoneStatus;
    if (status !== "SUBMITTED" && status !== "IN_REVIEW") {
        return {
            ok: false as const,
            error: `Only submitted milestones can be reviewed (this one is ${MILESTONE_STATUS_LABELS[status] ?? status}).`,
        };
    }
    const comment = input.comment?.trim().slice(0, 2000) || null;
    if (input.outcome === "needs_work" && !comment) {
        return {
            ok: false as const,
            error: "Tell the developer what needs work before sending it back.",
        };
    }
    const now = new Date();
    const updated = await Prisma.middlemanMilestone.update({
        where: { id: milestoneId },
        data:
            input.outcome === "approved"
                ? {
                      status: "RELEASED",
                      reviewOutcome: "approved",
                      reviewComment: comment,
                      reviewedAt: now,
                      releasedAt: now,
                  }
                : {
                      status: "FUNDED",
                      reviewOutcome: "needs_work",
                      reviewComment: comment,
                      reviewedAt: now,
                  },
    });
    return { ok: true as const, milestone: updated };
};

export const serializeMilestone = (milestone: MilestoneRecord) => ({
    id: milestone.id,
    orderIndex: milestone.orderIndex,
    title: milestone.title,
    description: milestone.description,
    amountUsd: milestone.amountUsd,
    amountRobux: milestone.amountRobux,
    status: milestone.status,
    statusLabel:
        MILESTONE_STATUS_LABELS[milestone.status as MiddlemanMilestoneStatus] ??
        milestone.status,
    dueAt: milestone.dueAt ? new Date(milestone.dueAt).toISOString() : null,
    fundedAt: milestone.fundedAt ? new Date(milestone.fundedAt).toISOString() : null,
    submittedAt: milestone.submittedAt
        ? new Date(milestone.submittedAt).toISOString()
        : null,
    reviewedAt: milestone.reviewedAt
        ? new Date(milestone.reviewedAt).toISOString()
        : null,
    releasedAt: milestone.releasedAt
        ? new Date(milestone.releasedAt).toISOString()
        : null,
    submissionNote: milestone.submissionNote ?? null,
    submissionUrl: milestone.submissionUrl ?? null,
    reviewComment: milestone.reviewComment ?? null,
    reviewOutcome: (milestone.reviewOutcome as MiddlemanReviewOutcome | null) ?? null,
    isFinalDelivery: Boolean(milestone.isFinalDelivery),
    createdAt: new Date(milestone.createdAt).toISOString(),
});

export type SerializedMilestone = ReturnType<typeof serializeMilestone>;

export const transitionMilestone = async (
    milestoneId: string,
    caseId: string,
    toStatus: MiddlemanMilestoneStatus
) => {
    const milestone = await Prisma.middlemanMilestone.findFirst({
        where: { id: milestoneId, caseId },
    });
    if (!milestone) {
        return { ok: false as const, error: "Milestone not found." };
    }
    const from = milestone.status as MiddlemanMilestoneStatus;
    if (!canTransitionMilestone(from, toStatus)) {
        return {
            ok: false as const,
            error: `Cannot move a ${MILESTONE_STATUS_LABELS[from]} milestone to ${MILESTONE_STATUS_LABELS[toStatus]}.`,
        };
    }
    const timestampField = STATUS_TIMESTAMP[toStatus];
    const updated = await Prisma.middlemanMilestone.update({
        where: { id: milestoneId },
        data: {
            status: toStatus,
            ...(timestampField ? { [timestampField]: new Date() } : {}),
        },
    });
    return { ok: true as const, milestone: updated };
};

type MilestoneRecord = Awaited<ReturnType<typeof listMilestones>>[number];

export const summarizeMilestones = (milestones: MilestoneRecord[]) => {
    const total = milestones.length;
    const released = milestones.filter((m) => m.status === "RELEASED").length;
    const current =
        milestones.find(
            (m) => m.status !== "RELEASED" && m.status !== "CANCELLED"
        ) ?? null;
    const fundedUsd = milestones
        .filter((m) => m.status !== "PENDING" && m.status !== "CANCELLED")
        .reduce((sum, m) => sum + (m.amountUsd ?? 0), 0);
    const releasedUsd = milestones
        .filter((m) => m.status === "RELEASED")
        .reduce((sum, m) => sum + (m.amountUsd ?? 0), 0);
    return { total, released, current, fundedUsd, releasedUsd };
};
