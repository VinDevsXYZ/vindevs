import { Prisma } from "@/utils/prisma";
import { logPrismaError } from "@/utils/prisma";
import {
    getQuotaProgress,
    type QuotaProgressEntry,
} from "@/services/StaffOSService/quota";
import { evaluateEligibility } from "@/services/StaffOSService/promotion";
import { getActiveStrikes } from "@/services/StaffOSService/punishment";
import { computeLeaveStatus } from "@/services/StaffOSService/leave";
import {
    summarizeEvaluations,
    type EvaluationSummary,
} from "@/services/StaffOSService/evaluation";
import {
    resolveStaffAccessSnapshot,
    normalizeDepartmentKey,
    normalizeRankKey,
} from "@/services/StaffService/permissions";
import {
    STAFF_DEPARTMENT_DEFINITIONS,
    STAFF_RANK_DEFINITIONS,
    STAFF_RANK_ORDER,
    type StaffDepartmentKey,
    type StaffRankKey,
} from "@/services/StaffService/definitions";

const rankLabel = (key: StaffRankKey) =>
    STAFF_RANK_DEFINITIONS.find((entry) => entry.key === key)?.label ?? key;

const departmentLabelOf = (key: StaffDepartmentKey) =>
    STAFF_DEPARTMENT_DEFINITIONS.find((entry) => entry.key === key)?.label ?? key;

export const LEAVE_STATUS_LABELS: Record<string, string> = {
    active: "Active",
    on_leave: "On Leave",
    returning: "Returning Soon",
};

/** Creates the per-(user,guild) StaffProfile row on first access. */
export const ensureStaffProfile = async (userId: string, guildId: string) => {
    try {
        return await Prisma.staffProfile.upsert({
            where: { userId_guildId: { userId, guildId } },
            create: { userId, guildId },
            update: {},
        });
    } catch (error) {
        logPrismaError("StaffOSService.ensureStaffProfile", error);
        return null;
    }
};

export type StaffProfileBoard = {
    userId: string;
    guildId: string;
    isStaff: boolean;
    isSuperuser: boolean;
    departments: {
        key: StaffDepartmentKey;
        label: string;
        rank: StaffRankKey | null;
        rankLabel: string | null;
        source: string;
    }[];
    highestRank: StaffRankKey | null;
    highestRankLabel: string | null;
    vinTokens: number;
    activityScore: number;
    trustScore: number;
    leaveStatus: string;
    leaveStatusLabel: string;
    rankSince: Date | null;
    activeStrikes: number;
    quota: QuotaProgressEntry[];
    promotionEligible: boolean;
    promotionNote: string | null;
    evaluation: EvaluationSummary;
};

export const getStaffProfileBoard = async (
    userId: string,
    guildId: string
): Promise<StaffProfileBoard> => {
    const snapshot = await resolveStaffAccessSnapshot(userId, { guildId });
    const departments: {
        key: StaffDepartmentKey;
        label: string;
        rank: StaffRankKey | null;
        rankLabel: string | null;
        source: string;
    }[] = snapshot.departments
        .filter((entry) => !entry.guildId || entry.guildId === guildId)
        .map((entry) => ({
            key: entry.key,
            label: entry.label,
            rank: entry.rank ?? null,
            rankLabel: entry.rank ? rankLabel(entry.rank) : null,
            source: entry.source as string,
        }));

    // The access snapshot short-circuits departments for superusers, and some
    // assignments may not have mapped cleanly, always merge the actual stored
    // StaffDepartmentAssignment rows so real memberships always show.
    const storedAssignments = await Prisma.staffDepartmentAssignment
        .findMany({
            where: { userId, active: true, OR: [{ guildId }, { guildId: null }] },
            select: { department: true, rank: true, source: true },
        })
        .catch(() => [] as { department: string; rank: string | null; source: string | null }[]);
    for (const assignment of storedAssignments) {
        const key = normalizeDepartmentKey(assignment.department ?? "");
        if (!key || departments.some((entry) => entry.key === key)) continue;
        const rank = assignment.rank ? normalizeRankKey(assignment.rank) : null;
        departments.push({
            key,
            label: departmentLabelOf(key),
            rank,
            rankLabel: rank ? rankLabel(rank) : null,
            source: assignment.source ?? "manual",
        });
    }

    const isStaff = snapshot.isSuperuser || departments.length > 0;

    const highestRank =
        departments
            .map((entry) => entry.rank)
            .filter((rank): rank is StaffRankKey => Boolean(rank))
            .sort(
                (left, right) =>
                    STAFF_RANK_ORDER.indexOf(left) -
                    STAFF_RANK_ORDER.indexOf(right)
            )[0] ?? null;

    const [profile, userProfile, strikes, quota, evaluation] =
        await Promise.all([
            isStaff
                ? ensureStaffProfile(userId, guildId)
                : Promise.resolve(null),
            Prisma.userProfile.findUnique({
                where: { discordId: userId },
                select: { vinTokensBalance: true },
            }),
            isStaff
                ? getActiveStrikes(userId, guildId)
                : Promise.resolve(
                      [] as Awaited<ReturnType<typeof getActiveStrikes>>
                  ),
            isStaff
                ? getQuotaProgress(userId, guildId)
                : Promise.resolve([] as QuotaProgressEntry[]),
            isStaff
                ? summarizeEvaluations(userId, guildId)
                : Promise.resolve({
                      sampleSize: 0,
                      averages: {
                          reliability: 0,
                          communication: 0,
                          judgment: 0,
                          initiative: 0,
                          teamwork: 0,
                      },
                      overall: 0,
                      strengths: [],
                      growthAreas: [],
                      lastEvaluatedAt: null,
                  } as EvaluationSummary),
        ]);

    // Promotion eligibility against the staffer's highest-ranked department.
    let promotionEligible = false;
    let promotionNote: string | null = null;
    const primaryDepartment = departments[0]?.key ?? null;
    if (isStaff && primaryDepartment) {
        try {
            const eligibility = await evaluateEligibility(
                userId,
                guildId,
                primaryDepartment
            );
            promotionEligible = eligibility.eligible;
            promotionNote = eligibility.note;
        } catch (error) {
            logPrismaError("StaffOSService.getStaffProfileBoard.eligibility", error);
        }
    }

    // Always derive leave status live from approved leaves, the stored field
    // is a cache that goes stale once a leave window passes.
    const leaveStatus = isStaff
        ? await computeLeaveStatus(userId, guildId)
        : "active";

    return {
        userId,
        guildId,
        isStaff,
        isSuperuser: snapshot.isSuperuser,
        departments,
        highestRank,
        highestRankLabel: highestRank ? rankLabel(highestRank) : null,
        vinTokens: userProfile?.vinTokensBalance ?? 0,
        activityScore: profile?.activityScore ?? 0,
        trustScore: profile?.trustScore ?? 50,
        leaveStatus,
        leaveStatusLabel: LEAVE_STATUS_LABELS[leaveStatus] ?? leaveStatus,
        rankSince: profile?.rankSince ?? null,
        activeStrikes: strikes.length,
        quota,
        promotionEligible,
        promotionNote,
        evaluation,
    };
};

/** Adjust a staffer's activity/trust scores (clamped 0–100), with audit. */
export const adjustStaffScores = async (
    userId: string,
    guildId: string,
    delta: { activity?: number; trust?: number }
) => {
    const profile = await ensureStaffProfile(userId, guildId);
    if (!profile) return null;
    const clamp = (value: number) => Math.max(0, Math.min(100, value));
    return Prisma.staffProfile.update({
        where: { userId_guildId: { userId, guildId } },
        data: {
            activityScore: clamp(profile.activityScore + (delta.activity ?? 0)),
            trustScore: clamp(profile.trustScore + (delta.trust ?? 0)),
        },
    });
};
