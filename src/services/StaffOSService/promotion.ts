import { Prisma } from "@/utils/prisma";
import { writeStaffAudit } from "@/services/StaffOSService/audit";
import { hasActiveMajorStrike } from "@/services/StaffOSService/punishment";
import { notifyPromotionDecision } from "@/services/StaffOSService/notify";
import { STAFF_DEPARTMENT_DEFINITIONS } from "@/services/StaffService/definitions";
import {
    getCycleKey,
    getPreviousCycleKeys,
} from "@/services/StaffOSService/cycles";
import { resolveQuotaRule } from "@/services/StaffOSService/quota";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";
import { invalidateSessionStaffContext } from "@/services/StaffService/sessionContext";
import {
    STAFF_RANK_ORDER,
    STAFF_RANK_DEFINITIONS,
    type StaffDepartmentKey,
    type StaffRankKey,
} from "@/services/StaffService/definitions";

const QUOTA_FLOOR_PERCENT = 80;
const REQUIRED_GOOD_CYCLES = 2;
const MIN_TRUST_SCORE = 60;
const MIN_RANK_DAYS = 30;

const rankLabel = (key: StaffRankKey) =>
    STAFF_RANK_DEFINITIONS.find((entry) => entry.key === key)?.label ?? key;

export type EligibilityCheck = {
    label: string;
    passed: boolean;
    detail: string;
};

export type EligibilityResult = {
    department: StaffDepartmentKey;
    currentRank: StaffRankKey | null;
    nextRank: StaffRankKey | null;
    eligible: boolean;
    checks: EligibilityCheck[];
    note: string;
};

const nextRankUp = (rank: StaffRankKey | null): StaffRankKey | null => {
    if (!rank) return "base";
    const index = STAFF_RANK_ORDER.indexOf(rank);
    if (index <= 0) return null; // already department_leader (top) or unknown
    return STAFF_RANK_ORDER[index - 1] ?? null;
};

export const evaluateEligibility = async (
    userId: string,
    guildId: string,
    department: StaffDepartmentKey
): Promise<EligibilityResult> => {
    const snapshot = await resolveStaffAccessSnapshot(userId, { guildId });
    const summary = snapshot.departments.find(
        (entry) => entry.key === department
    );
    const currentRank = summary?.rank ?? null;
    const nextRank = nextRankUp(currentRank);

    const rule = await resolveQuotaRule(guildId, department, currentRank);
    const recentCycles = [
        getCycleKey(rule.period),
        ...getPreviousCycleKeys(rule.period, REQUIRED_GOOD_CYCLES),
    ];
    const logs = await Prisma.staffQuotaLog.findMany({
        where: {
            userId,
            guildId,
            department,
            metric: rule.metric,
            cycleKey: { in: recentCycles },
        },
        select: { cycleKey: true, percent: true },
    });
    const goodCycles = logs.filter(
        (log) => log.percent >= QUOTA_FLOOR_PERCENT
    ).length;

    const profile = await Prisma.staffProfile.findUnique({
        where: { userId_guildId: { userId, guildId } },
        select: { trustScore: true, rankSince: true },
    });
    const trustScore = profile?.trustScore ?? 50;
    const rankSince = profile?.rankSince ?? null;
    const rankDays = rankSince
        ? Math.floor((Date.now() - rankSince.getTime()) / (24 * 60 * 60 * 1000))
        : null;

    const majorStrike = await hasActiveMajorStrike(userId, guildId);

    const checks: EligibilityCheck[] = [
        {
            label: "Quota performance",
            passed: goodCycles >= REQUIRED_GOOD_CYCLES,
            detail: `${goodCycles}/${REQUIRED_GOOD_CYCLES} recent cycles ≥ ${QUOTA_FLOOR_PERCENT}%`,
        },
        {
            label: "No active major strike",
            passed: !majorStrike,
            detail: majorStrike
                ? "Active major/severe strike on record"
                : "Clean record",
        },
        {
            label: "Trust score",
            passed: trustScore >= MIN_TRUST_SCORE,
            detail: `${trustScore}/${MIN_TRUST_SCORE} required`,
        },
        {
            label: "Time served at rank",
            passed: rankDays === null ? false : rankDays >= MIN_RANK_DAYS,
            detail:
                rankDays === null
                    ? "Rank tenure unknown, set on next enrollment"
                    : `${rankDays}d / ${MIN_RANK_DAYS}d required`,
        },
        {
            label: "Room to promote",
            passed: Boolean(nextRank),
            detail: nextRank
                ? `${rankLabel(currentRank ?? "base")} → ${rankLabel(nextRank)}`
                : "Already at the highest rank",
        },
    ];

    const eligible = checks.every((check) => check.passed);

    return {
        department,
        currentRank,
        nextRank,
        eligible,
        checks,
        note: eligible
            ? "Eligible for review, not a guaranteed promotion."
            : "Not yet eligible. Address the failing requirements above.",
    };
};

export const requestPromotion = async (
    userId: string,
    guildId: string,
    department: StaffDepartmentKey
) => {
    const eligibility = await evaluateEligibility(userId, guildId, department);
    if (!eligibility.nextRank) {
        return {
            ok: false as const,
            reason: "No higher rank to promote into.",
            eligibility,
        };
    }

    const existing = await Prisma.staffPromotionRequest.findFirst({
        where: {
            userId,
            guildId,
            department,
            status: { in: ["pending", "eligible_review"] },
        },
    });
    if (existing) {
        return {
            ok: false as const,
            reason: "You already have an open promotion request for this department.",
            eligibility,
        };
    }

    const request = await Prisma.staffPromotionRequest.create({
        data: {
            userId,
            guildId,
            department,
            fromRank: eligibility.currentRank ?? "base",
            toRank: eligibility.nextRank,
            status: eligibility.eligible ? "eligible_review" : "pending",
            eligible: eligibility.eligible,
            eligibilitySnapshot: JSON.stringify(eligibility.checks),
        },
    });

    await writeStaffAudit({
        guildId,
        actorId: userId,
        action: "staff_promotion.request",
        targetId: userId,
        metadata: {
            department,
            toRank: eligibility.nextRank,
            eligible: eligibility.eligible,
        },
    });

    return { ok: true as const, request, eligibility };
};

export const reviewPromotion = async (
    requestId: string,
    reviewerId: string,
    decision: "approve" | "reject",
    note?: string
) => {
    const request = await Prisma.staffPromotionRequest.findUnique({
        where: { id: requestId },
    });
    if (!request) return null;

    if (decision === "approve") {
        // Apply the rank change on the matching department assignment.
        const assignment = await Prisma.staffDepartmentAssignment.findFirst({
            where: {
                userId: request.userId,
                department: request.department,
                active: true,
                OR: [{ guildId: request.guildId }, { guildId: null }],
            },
        });
        if (assignment) {
            await Prisma.staffDepartmentAssignment.update({
                where: { id: assignment.id },
                data: { rank: request.toRank },
            });
            // Rank gates senior-only staff areas; drop the cached web snapshot
            // so the promotion lands without a ten-minute wait.
            invalidateSessionStaffContext(request.userId);
        }
        await Prisma.staffProfile.upsert({
            where: {
                userId_guildId: {
                    userId: request.userId,
                    guildId: request.guildId,
                },
            },
            create: {
                userId: request.userId,
                guildId: request.guildId,
                rankSince: new Date(),
                lastPromotedAt: new Date(),
            },
            update: { rankSince: new Date(), lastPromotedAt: new Date() },
        });
    }

    const updated = await Prisma.staffPromotionRequest.update({
        where: { id: requestId },
        data: {
            status: decision === "approve" ? "approved" : "rejected",
            reviewedBy: reviewerId,
            reviewNote: note ?? null,
            reviewedAt: new Date(),
        },
    });

    await writeStaffAudit({
        guildId: request.guildId,
        actorId: reviewerId,
        action: `staff_promotion.${decision}`,
        targetId: request.userId,
        metadata: { requestId, department: request.department, note: note ?? null },
    });

    const departmentName =
        STAFF_DEPARTMENT_DEFINITIONS.find(
            (entry) => entry.key === request.department
        )?.label ?? request.department;
    void notifyPromotionDecision(request.userId, {
        decision,
        department: departmentName,
        toRank: rankLabel(request.toRank as StaffRankKey),
        note: note ?? null,
    });

    return updated;
};

export const listPromotionRequests = (
    guildId: string,
    options?: { status?: string; limit?: number }
) =>
    Prisma.staffPromotionRequest.findMany({
        where: {
            guildId,
            ...(options?.status ? { status: options.status } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: Math.min(Math.max(options?.limit ?? 100, 1), 300),
    });

export const getUserPromotionRequests = (userId: string, guildId: string) =>
    Prisma.staffPromotionRequest.findMany({
        where: { userId, guildId },
        orderBy: { createdAt: "desc" },
    });
