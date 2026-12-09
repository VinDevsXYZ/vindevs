import { Prisma } from "@/utils/prisma";
import { logPrismaError } from "@/utils/prisma";
import { writeStaffAudit } from "@/services/StaffOSService/audit";
import { notifyPunishment } from "@/services/StaffOSService/notify";
import { normalizeRankKey } from "@/services/StaffService/permissions";
import { invalidateSessionStaffContext } from "@/services/StaffService/sessionContext";
import {
    STAFF_RANK_DEFINITIONS,
    STAFF_RANK_ORDER,
    type StaffRankKey,
} from "@/services/StaffService/definitions";

export type StaffPunishmentType =
    | "reminder"
    | "deduction"
    | "strike"
    | "demotion"
    | "removal";

export type StaffPunishmentSeverity = "minor" | "major" | "severe";

/** Strikes auto-expire after this many days unless flagged `severe`. */
export const STRIKE_DEFAULT_EXPIRY_DAYS = 90;

const rankLabel = (key: StaffRankKey) =>
    STAFF_RANK_DEFINITIONS.find((entry) => entry.key === key)?.label ?? key;

const addDays = (date: Date, days: number) => {
    const next = new Date(date.getTime());
    next.setUTCDate(next.getUTCDate() + days);
    return next;
};

export type IssuePunishmentInput = {
    userId: string;
    guildId: string;
    type: StaffPunishmentType;
    reason: string;
    issuedBy: string;
    severity?: StaffPunishmentSeverity;
    department?: string | null;
    /** For `deduction`: positive amount of Vintokens to remove. */
    vinTokenAmount?: number;
    /** Override strike expiry (days). Ignored for `severe`. */
    expiresInDays?: number;
    relatedCycleKey?: string | null;
};

export type IssuePunishmentResult = {
    punishmentId: string;
    type: StaffPunishmentType;
    sideEffect: string | null;
};

/**
 * Issues a tiered staff punishment and applies its side effect:
 *  - deduction → removes Vintokens (UserProfile.vinTokensBalance)
 *  - demotion  → moves the staffer one rank down their department assignment
 *  - removal   → deactivates the staffer's department assignment(s)
 *  - reminder / strike → record only (strikes gate promotions until they expire)
 */
export const issuePunishment = async (
    input: IssuePunishmentInput
): Promise<IssuePunishmentResult> => {
    const severity = input.severity ?? "minor";
    let sideEffect: string | null = null;
    let vinTokenDelta: number | null = null;

    if (input.type === "deduction") {
        const amount = Math.max(0, Math.round(input.vinTokenAmount ?? 0));
        if (amount > 0) {
            vinTokenDelta = -amount;
            try {
                const profile = await Prisma.userProfile.findUnique({
                    where: { discordId: input.userId },
                    select: { vinTokensBalance: true },
                });
                const current = profile?.vinTokensBalance ?? 0;
                const next = Math.max(0, current - amount);
                await Prisma.userProfile.upsert({
                    where: { discordId: input.userId },
                    create: { discordId: input.userId, vinTokensBalance: next },
                    update: { vinTokensBalance: next },
                });
                sideEffect = `Deducted ${amount} Vintokens (${current} → ${next}).`;
            } catch (error) {
                logPrismaError("StaffOSService.issuePunishment.deduction", error);
            }
        }
    }

    if (input.type === "demotion") {
        sideEffect = await applyDemotion(
            input.userId,
            input.guildId,
            input.department ?? null
        );
    }

    if (input.type === "removal") {
        sideEffect = await applyRemoval(
            input.userId,
            input.guildId,
            input.department ?? null
        );
    }

    const expiresAt =
        input.type === "strike" && severity !== "severe"
            ? addDays(
                  new Date(),
                  input.expiresInDays ?? STRIKE_DEFAULT_EXPIRY_DAYS
              )
            : null;

    const punishment = await Prisma.staffPunishment.create({
        data: {
            userId: input.userId,
            guildId: input.guildId,
            type: input.type,
            reason: input.reason,
            severity,
            issuedBy: input.issuedBy,
            department: input.department ?? null,
            vinTokenDelta,
            expiresAt,
            active: true,
            relatedCycleKey: input.relatedCycleKey ?? null,
        },
    });

    await writeStaffAudit({
        guildId: input.guildId,
        actorId: input.issuedBy,
        action: `staff_punishment.${input.type}`,
        targetId: input.userId,
        metadata: { severity, reason: input.reason, sideEffect },
    });

    void notifyPunishment(input.userId, {
        type: input.type,
        reason: input.reason,
        severity,
        sideEffect,
    });

    return { punishmentId: punishment.id, type: input.type, sideEffect };
};

const applyDemotion = async (
    userId: string,
    guildId: string,
    department: string | null
): Promise<string | null> => {
    try {
        const assignments = await Prisma.staffDepartmentAssignment.findMany({
            where: {
                userId,
                active: true,
                ...(department ? { department } : {}),
                OR: [{ guildId }, { guildId: null }],
            },
        });
        const target = assignments[0];
        if (!target) return "No active department assignment to demote.";

        const currentRank = target.rank
            ? normalizeRankKey(target.rank)
            : "base";
        const currentIndex =
            currentRank !== null
                ? STAFF_RANK_ORDER.indexOf(currentRank)
                : STAFF_RANK_ORDER.indexOf("base");
        const nextIndex = Math.min(
            currentIndex + 1,
            STAFF_RANK_ORDER.length - 1
        );
        if (nextIndex === currentIndex) {
            return `Already at the lowest rank (${rankLabel(STAFF_RANK_ORDER[nextIndex]!)}).`;
        }
        const nextRank = STAFF_RANK_ORDER[nextIndex]!;
        await Prisma.staffDepartmentAssignment.update({
            where: { id: target.id },
            data: { rank: nextRank },
        });
        // Rank gates senior-only staff areas, so drop the cached web snapshot.
        invalidateSessionStaffContext(userId);
        return `Demoted in ${target.department}: ${rankLabel(STAFF_RANK_ORDER[currentIndex]!)} → ${rankLabel(nextRank)}.`;
    } catch (error) {
        logPrismaError("StaffOSService.applyDemotion", error);
        return null;
    }
};

const applyRemoval = async (
    userId: string,
    guildId: string,
    department: string | null
): Promise<string | null> => {
    try {
        const result = await Prisma.staffDepartmentAssignment.updateMany({
            where: {
                userId,
                active: true,
                ...(department ? { department } : {}),
                OR: [{ guildId }, { guildId: null }],
            },
            data: { active: false },
        });
        // Removal must bite immediately, the cached session snapshot would
        // otherwise keep the dashboard open to them for up to ten minutes.
        invalidateSessionStaffContext(userId);
        return `Deactivated ${result.count} department assignment(s).`;
    } catch (error) {
        logPrismaError("StaffOSService.applyRemoval", error);
        return null;
    }
};

export const getActiveStrikes = async (userId: string, guildId: string) => {
    const now = new Date();
    const strikes = await Prisma.staffPunishment.findMany({
        where: { userId, guildId, type: "strike", active: true },
        orderBy: { createdAt: "desc" },
    });
    return strikes.filter(
        (strike) => !strike.expiresAt || strike.expiresAt > now
    );
};

export const hasActiveMajorStrike = async (userId: string, guildId: string) => {
    const strikes = await getActiveStrikes(userId, guildId);
    return strikes.some(
        (strike) =>
            strike.severity === "major" || strike.severity === "severe"
    );
};

export const listPunishments = async (userId: string, guildId: string) => {
    return Prisma.staffPunishment.findMany({
        where: { userId, guildId },
        orderBy: { createdAt: "desc" },
    });
};

export const revokePunishment = async (
    punishmentId: string,
    actorId: string
) => {
    const punishment = await Prisma.staffPunishment.findUnique({
        where: { id: punishmentId },
    });
    if (!punishment) return null;
    const updated = await Prisma.staffPunishment.update({
        where: { id: punishmentId },
        data: { active: false },
    });
    await writeStaffAudit({
        guildId: punishment.guildId,
        actorId,
        action: "staff_punishment.revoke",
        targetId: punishment.userId,
        metadata: { punishmentId, type: punishment.type },
    });
    return updated;
};

/** Sweep: deactivate expired (non-severe) strikes. Returns count expired. */
export const expireStrikes = async (): Promise<number> => {
    try {
        const result = await Prisma.staffPunishment.updateMany({
            where: {
                type: "strike",
                active: true,
                severity: { not: "severe" },
                expiresAt: { lte: new Date() },
            },
            data: { active: false },
        });
        return result.count;
    } catch (error) {
        logPrismaError("StaffOSService.expireStrikes", error);
        return 0;
    }
};
