import { Prisma } from "@utils/prisma";

export type MiddlemanReputation = {
    userId: string;
    level: number;
    xp: number;
    xpForNextLevel: number;
    xpIntoLevel: number;
    completedDeals: number;
    totalDeals: number;
    openDisputes: number;
    successRate: number; // 0-100
    avgRating: number; // 0-5
    ratingCount: number;
    memberSince: Date | null;
    yearsOnPlatform: number;
    totalVolumeUsd: number;
};

const XP_PER_LEVEL = 600;

const levelFromXp = (xp: number) => {
    const level = Math.floor(xp / XP_PER_LEVEL) + 1;
    const xpIntoLevel = xp - (level - 1) * XP_PER_LEVEL;
    return { level, xpIntoLevel, xpForNextLevel: XP_PER_LEVEL };
};

/**
 * Derive a user's reputation entirely from existing case + rating data, so the
 * party cards and sidebar block stay truthful without a separate XP store.
 */
export const computeUserReputation = async (
    userId: string
): Promise<MiddlemanReputation> => {
    const [allCases, ratingAgg] = await Promise.all([
        Prisma.middlemanCase.findMany({
            where: { OR: [{ developerId: userId }, { clientId: userId }] },
            select: {
                status: true,
                paymentStatus: true,
                createdAt: true,
                paymentAmountUsd: true,
                dealStage: true,
                fundedAt: true,
            },
        }),
        Prisma.middlemanCaseRating.aggregate({
            where: { targetId: userId },
            _avg: { score: true },
            _count: { _all: true },
        }),
    ]);

    // Offers that were never accepted (pending/declined/expired/cancelled at
    // the offer step) are not deals: they must not count as disputes, dilute
    // the level, or crater the success rate.
    const NEVER_ACCEPTED = new Set(["OFFER", "DECLINED", "EXPIRED"]);
    const cases = allCases.filter((c) => {
        const stage = String(c.dealStage ?? "").toUpperCase();
        if (!stage) return true;
        if (NEVER_ACCEPTED.has(stage)) return false;
        if (stage === "CANCELLED" && !c.fundedAt) return false;
        return true;
    });

    const totalDeals = cases.length;
    const completedDeals = cases.filter((c) => c.status === "COMPLETED").length;
    // Volume counts money that actually moved: legacy completions (staff
    // confirmed release) or funded protected deals.
    const totalVolumeUsd = cases
        .filter((c) => c.status === "COMPLETED" && (!c.dealStage || c.fundedAt))
        .reduce((sum, c) => sum + (c.paymentAmountUsd ?? 0), 0);
    const openDisputes = cases.filter(
        (c) =>
            String(c.paymentStatus ?? "").toUpperCase() === "DISPUTED" ||
            (c.status === "CANCELLED" && !c.dealStage)
    ).length;

    const resolved = completedDeals + openDisputes;
    const successRate =
        resolved > 0 ? Math.round((completedDeals / resolved) * 100) : 100;

    const ratingCount = ratingAgg._count._all ?? 0;
    const avgRating = Number((ratingAgg._avg.score ?? 0).toFixed(2));

    const memberSince = cases.reduce<Date | null>((earliest, c) => {
        const created = new Date(c.createdAt);
        return !earliest || created < earliest ? created : earliest;
    }, null);
    const yearsOnPlatform = memberSince
        ? Math.max(
              0,
              Math.round(
                  ((Date.now() - memberSince.getTime()) /
                      (1000 * 60 * 60 * 24 * 365)) *
                      10
              ) / 10
          )
        : 0;

    const xp = Math.max(
        0,
        completedDeals * 100 +
            ratingCount * 25 +
            Math.round(avgRating * 10) -
            openDisputes * 40
    );
    const { level, xpIntoLevel, xpForNextLevel } = levelFromXp(xp);

    return {
        userId,
        level,
        xp,
        xpForNextLevel,
        xpIntoLevel,
        completedDeals,
        totalDeals,
        openDisputes,
        successRate,
        avgRating,
        ratingCount,
        memberSince,
        yearsOnPlatform,
        totalVolumeUsd,
    };
};
