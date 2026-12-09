import { Prisma } from "@/utils/prisma";
import { logPrismaError } from "@/utils/prisma";
import { writeStaffAudit } from "@/services/StaffOSService/audit";
import {
    issuePunishment,
    type StaffPunishmentType,
} from "@/services/StaffOSService/punishment";
import { hasApprovedLeaveCovering } from "@/services/StaffOSService/leave";
import { notifyReward } from "@/services/StaffOSService/notify";
import {
    getCycleKey,
    getCycleBounds,
    type QuotaPeriod,
} from "@/services/StaffOSService/cycles";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";
import {
    STAFF_DEPARTMENT_DEFINITIONS,
    type StaffDepartmentKey,
    type StaffRankKey,
} from "@/services/StaffService/definitions";

export type RewardTier = "none" | "half" | "full" | "bonus";

/** Vintokens granted per reward tier when a cycle is settled. */
export const REWARD_AMOUNTS: Record<Exclude<RewardTier, "none">, number> = {
    half: 25,
    full: 75,
    bonus: 150,
};

/** Percent at/below which a missed-quota cycle triggers the fairness ladder. */
export const QUOTA_MET_PERCENT = 100;

export const QUOTA_METRIC_KEYS = [
    "reports_handled",
    "tickets_closed",
    "events_hosted",
    "audits",
    "reviews",
    "custom",
] as const;

export type QuotaMetric = (typeof QUOTA_METRIC_KEYS)[number];

export const QUOTA_METRIC_LABELS: Record<QuotaMetric, string> = {
    reports_handled: "Reports handled",
    tickets_closed: "Tickets closed",
    events_hosted: "Events hosted",
    audits: "Audits",
    reviews: "Reviews",
    custom: "Custom (logged manually)",
};

type QuotaRuleShape = {
    metric: QuotaMetric;
    target: number;
    period: QuotaPeriod;
};

/** Sensible per-department defaults (overridable via StaffQuotaRule). */
const DEFAULT_QUOTAS: Record<StaffDepartmentKey, QuotaRuleShape> = {
    moderation: { metric: "reports_handled", target: 30, period: "monthly" },
    administration: { metric: "audits", target: 4, period: "monthly" },
    scam_investigation: { metric: "audits", target: 3, period: "monthly" },
    marketplace: { metric: "reviews", target: 20, period: "monthly" },
    community_representatives: {
        metric: "tickets_closed",
        target: 50,
        period: "monthly",
    },
    admissions_evaluators: { metric: "reviews", target: 10, period: "monthly" },
    class_hosting: {
        metric: "events_hosted",
        target: 4,
        period: "monthly",
    },
};

const AUTO_METRICS: ReadonlySet<QuotaMetric> = new Set([
    "reports_handled",
    "tickets_closed",
]);

const departmentLabel = (key: StaffDepartmentKey) =>
    STAFF_DEPARTMENT_DEFINITIONS.find((entry) => entry.key === key)?.label ??
    key;

export const tierForPercent = (percent: number): RewardTier => {
    if (percent >= 150) return "bonus";
    if (percent >= 100) return "full";
    if (percent >= 50) return "half";
    return "none";
};

export const resolveQuotaRule = async (
    guildId: string,
    department: StaffDepartmentKey,
    rank?: StaffRankKey | null,
): Promise<QuotaRuleShape> => {
    try {
        const rules = await Prisma.staffQuotaRule.findMany({
            where: { guildId, department },
        });
        // Prefer a rank-specific rule, else a department-wide rule.
        const rankRule = rank
            ? rules.find((rule) => rule.rank === rank)
            : undefined;
        const anyRule = rankRule ?? rules.find((rule) => !rule.rank);
        if (anyRule) {
            return {
                metric: anyRule.metric as QuotaMetric,
                target: anyRule.target,
                period: (anyRule.period as QuotaPeriod) ?? "monthly",
            };
        }
    } catch (error) {
        logPrismaError("StaffOSService.resolveQuotaRule", error);
    }
    return DEFAULT_QUOTAS[department];
};

/** Live count for auto-derived metrics; persisted log value for manual ones. */
const computeCounted = async (
    userId: string,
    guildId: string,
    department: StaffDepartmentKey,
    rule: QuotaRuleShape,
    bounds: { start: Date; end: Date },
    cycleKey: string,
): Promise<number> => {
    if (rule.metric === "reports_handled") {
        try {
            const infractions = await Prisma.userInfraction.findMany({
                where: {
                    infractionAuthorId: userId,
                    infractionReversed: false,
                },
                select: { issuedTimestamp: true },
            });
            return infractions.filter((entry) => {
                const ts = Number(entry.issuedTimestamp);
                return (
                    Number.isFinite(ts) &&
                    ts >= bounds.start.getTime() &&
                    ts < bounds.end.getTime()
                );
            }).length;
        } catch (error) {
            logPrismaError("StaffOSService.computeCounted.reports", error);
            return 0;
        }
    }

    if (rule.metric === "tickets_closed") {
        try {
            return await Prisma.ticket.count({
                where: {
                    closedById: userId,
                    status: "CLOSED",
                    updatedAt: { gte: bounds.start, lt: bounds.end },
                },
            });
        } catch (error) {
            logPrismaError("StaffOSService.computeCounted.tickets", error);
            return 0;
        }
    }

    // Manual metric, value lives in the StaffQuotaLog.
    try {
        const log = await Prisma.staffQuotaLog.findUnique({
            where: {
                userId_guildId_department_metric_cycleKey: {
                    userId,
                    guildId,
                    department,
                    metric: rule.metric,
                    cycleKey,
                },
            },
            select: { counted: true },
        });
        return log?.counted ?? 0;
    } catch (error) {
        logPrismaError("StaffOSService.computeCounted.manual", error);
        return 0;
    }
};

const persistQuotaLog = async (
    userId: string,
    guildId: string,
    department: StaffDepartmentKey,
    metric: QuotaMetric,
    cycleKey: string,
    counted: number,
    target: number,
    percent: number,
    tier: RewardTier,
) => {
    try {
        await Prisma.staffQuotaLog.upsert({
            where: {
                userId_guildId_department_metric_cycleKey: {
                    userId,
                    guildId,
                    department,
                    metric,
                    cycleKey,
                },
            },
            create: {
                userId,
                guildId,
                department,
                metric,
                cycleKey,
                counted,
                target,
                percent,
                rewardTier: tier,
            },
            update: { counted, target, percent, rewardTier: tier },
        });
    } catch (error) {
        logPrismaError("StaffOSService.persistQuotaLog", error);
    }
};

export type QuotaProgressEntry = {
    department: StaffDepartmentKey;
    departmentLabel: string;
    metric: QuotaMetric;
    period: QuotaPeriod;
    cycleKey: string;
    counted: number;
    target: number;
    percent: number;
    tier: RewardTier;
    auto: boolean;
    rewarded: boolean;
};

export const getQuotaProgress = async (
    userId: string,
    guildId: string,
): Promise<QuotaProgressEntry[]> => {
    const snapshot = await resolveStaffAccessSnapshot(userId, { guildId });
    const departments = snapshot.departments.filter(
        (entry) => !entry.guildId || entry.guildId === guildId,
    );

    const entries: QuotaProgressEntry[] = [];
    const seen = new Set<StaffDepartmentKey>();
    for (const summary of departments) {
        if (seen.has(summary.key)) continue;
        seen.add(summary.key);

        const rule = await resolveQuotaRule(guildId, summary.key, summary.rank);
        const cycleKey = getCycleKey(rule.period);
        const bounds = getCycleBounds(rule.period, cycleKey);
        const counted = await computeCounted(
            userId,
            guildId,
            summary.key,
            rule,
            bounds,
            cycleKey,
        );
        const percent =
            rule.target > 0 ? Math.round((counted / rule.target) * 100) : 0;
        const tier = tierForPercent(percent);
        await persistQuotaLog(
            userId,
            guildId,
            summary.key,
            rule.metric,
            cycleKey,
            counted,
            rule.target,
            percent,
            tier,
        );
        const log = await Prisma.staffQuotaLog.findUnique({
            where: {
                userId_guildId_department_metric_cycleKey: {
                    userId,
                    guildId,
                    department: summary.key,
                    metric: rule.metric,
                    cycleKey,
                },
            },
            select: { rewardedAt: true },
        });

        entries.push({
            department: summary.key,
            departmentLabel: departmentLabel(summary.key),
            metric: rule.metric,
            period: rule.period,
            cycleKey,
            counted,
            target: rule.target,
            percent,
            tier,
            auto: AUTO_METRICS.has(rule.metric),
            rewarded: Boolean(log?.rewardedAt),
        });
    }
    return entries;
};

/** Manually add to a (manual-metric) quota log, `/quota log`. */
export const incrementQuotaLog = async (
    userId: string,
    guildId: string,
    department: StaffDepartmentKey,
    amount: number,
    actorId: string,
) => {
    const rule = await resolveQuotaRule(guildId, department);
    const cycleKey = getCycleKey(rule.period);
    const existing = await Prisma.staffQuotaLog.findUnique({
        where: {
            userId_guildId_department_metric_cycleKey: {
                userId,
                guildId,
                department,
                metric: rule.metric,
                cycleKey,
            },
        },
        select: { counted: true },
    });
    const counted = Math.max(0, (existing?.counted ?? 0) + Math.round(amount));
    const percent =
        rule.target > 0 ? Math.round((counted / rule.target) * 100) : 0;
    await persistQuotaLog(
        userId,
        guildId,
        department,
        rule.metric,
        cycleKey,
        counted,
        rule.target,
        percent,
        tierForPercent(percent),
    );
    await writeStaffAudit({
        guildId,
        actorId,
        action: "staff_quota.log",
        targetId: userId,
        metadata: { department, amount, counted, cycleKey },
    });
    return { counted, target: rule.target, percent, cycleKey };
};

export const setQuotaRule = async (input: {
    guildId: string;
    department: StaffDepartmentKey;
    metric: QuotaMetric;
    target: number;
    period: QuotaPeriod;
    rank?: StaffRankKey | null;
    actorId: string;
}) => {
    // `rank` is nullable, which Prisma cannot use inside a composite `findUnique`
    // where-clause, so resolve the existing rule manually before writing.
    const existingRule = await Prisma.staffQuotaRule.findFirst({
        where: {
            guildId: input.guildId,
            department: input.department,
            rank: input.rank ?? null,
            metric: input.metric,
        },
        select: { id: true },
    });
    const rule = existingRule
        ? await Prisma.staffQuotaRule.update({
              where: { id: existingRule.id },
              data: { target: input.target, period: input.period },
          })
        : await Prisma.staffQuotaRule.create({
              data: {
                  guildId: input.guildId,
                  department: input.department,
                  rank: input.rank ?? null,
                  metric: input.metric,
                  target: input.target,
                  period: input.period,
              },
          });
    await writeStaffAudit({
        guildId: input.guildId,
        actorId: input.actorId,
        action: "staff_quota.set_rule",
        metadata: {
            department: input.department,
            metric: input.metric,
            target: input.target,
            period: input.period,
        },
    });
    return rule;
};

/**
 * Settle rewards for a user's current cycles: credits Vintokens once per
 * cycle/department when the tier is half/full/bonus and not yet rewarded.
 */
export const evaluateRewards = async (
    userId: string,
    guildId: string,
): Promise<
    { department: StaffDepartmentKey; tier: RewardTier; amount: number }[]
> => {
    const progress = await getQuotaProgress(userId, guildId);
    const granted: {
        department: StaffDepartmentKey;
        tier: RewardTier;
        amount: number;
    }[] = [];

    for (const entry of progress) {
        if (entry.tier === "none" || entry.rewarded) continue;
        const amount = REWARD_AMOUNTS[entry.tier];

        try {
            const profile = await Prisma.userProfile.findUnique({
                where: { discordId: userId },
                select: { vinTokensBalance: true },
            });
            const next = (profile?.vinTokensBalance ?? 0) + amount;
            await Prisma.userProfile.upsert({
                where: { discordId: userId },
                create: { discordId: userId, vinTokensBalance: next },
                update: { vinTokensBalance: next },
            });
            await Prisma.staffQuotaLog.updateMany({
                where: {
                    userId,
                    guildId,
                    department: entry.department,
                    metric: entry.metric,
                    cycleKey: entry.cycleKey,
                },
                data: { rewardTier: entry.tier, rewardedAt: new Date() },
            });
            await Prisma.staffRewardLog.create({
                data: {
                    userId,
                    guildId,
                    amount,
                    reason: `Quota ${entry.tier} (${entry.departmentLabel} ${entry.cycleKey})`,
                    cycleKey: entry.cycleKey,
                },
            });
            await writeStaffAudit({
                guildId,
                actorId: "system",
                action: "staff_quota.reward",
                targetId: userId,
                metadata: {
                    department: entry.department,
                    tier: entry.tier,
                    amount,
                    cycleKey: entry.cycleKey,
                },
            });
            void notifyReward(userId, {
                amount,
                reason: `Quota ${entry.tier} for ${entry.departmentLabel} (${entry.cycleKey}).`,
            });
            granted.push({
                department: entry.department,
                tier: entry.tier,
                amount,
            });
        } catch (error) {
            logPrismaError("StaffOSService.evaluateRewards", error);
        }
    }
    return granted;
};

export type MissedQuotaOutcome =
    | { action: "met" }
    | { action: "suppressed_leave" }
    | { action: StaffPunishmentType; priorMisses: number };

/**
 * Fairness ladder for a missed cycle:
 *   covered by approved leave → suppressed
 *   1st miss → reminder, 2nd → Vintoken deduction, 3rd+ → strike.
 */
export const applyMissedQuotaAction = async (
    userId: string,
    guildId: string,
    department: StaffDepartmentKey,
    cycleKey: string,
): Promise<MissedQuotaOutcome> => {
    const rule = await resolveQuotaRule(guildId, department);
    const bounds = getCycleBounds(rule.period, cycleKey);

    const log = await Prisma.staffQuotaLog.findUnique({
        where: {
            userId_guildId_department_metric_cycleKey: {
                userId,
                guildId,
                department,
                metric: rule.metric,
                cycleKey,
            },
        },
        select: { percent: true },
    });
    const percent = log?.percent ?? 0;
    if (percent >= QUOTA_MET_PERCENT) return { action: "met" };

    if (await hasApprovedLeaveCovering(userId, guildId, bounds)) {
        return { action: "suppressed_leave" };
    }

    const priorMisses = await Prisma.staffQuotaLog.count({
        where: {
            userId,
            guildId,
            department,
            metric: rule.metric,
            percent: { lt: QUOTA_MET_PERCENT },
            cycleKey: { lt: cycleKey },
        },
    });

    const reason = `Missed ${department} quota for ${cycleKey} (${percent}% of ${rule.target}).`;
    let type: StaffPunishmentType;
    if (priorMisses === 0) {
        type = "reminder";
        await issuePunishment({
            userId,
            guildId,
            type,
            reason,
            issuedBy: "system",
            department,
            severity: "minor",
            relatedCycleKey: cycleKey,
        });
    } else if (priorMisses === 1) {
        type = "deduction";
        await issuePunishment({
            userId,
            guildId,
            type,
            reason,
            issuedBy: "system",
            department,
            severity: "minor",
            vinTokenAmount: 25,
            relatedCycleKey: cycleKey,
        });
    } else {
        type = "strike";
        await issuePunishment({
            userId,
            guildId,
            type,
            reason,
            issuedBy: "system",
            department,
            severity: "major",
            relatedCycleKey: cycleKey,
        });
    }

    return { action: type, priorMisses };
};

export const getRewardHistory = (userId: string, guildId: string) =>
    Prisma.staffRewardLog.findMany({
        where: { userId, guildId },
        orderBy: { createdAt: "desc" },
        take: 50,
    });
