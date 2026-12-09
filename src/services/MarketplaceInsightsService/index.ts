import { Prisma } from "@utils/prisma";
import { container } from "@sapphire/framework";
import { appendVisibleGuildFieldFilters } from "@/services/GuildVisibilityService";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export type ExperimentalBadgeSpotlight = {
    key:
        | "top_seller"
        | "fastest_growth"
        | "elite_vendor"
        | "power_buyer";
    title: string;
    badgeLabel: string;
    userId: string | null;
    userLabel: string;
    metricLabel: string;
    winner: {
        userId: string | null;
        userLabel: string;
        username: string | null;
        avatarUrl: string | null;
        profileHref: string;
        infoLine: string;
    };
    score: number;
    tierLabel: "Legend" | "Elite" | "Rising" | "Starter";
    momentumLabel: string;
    spotlightLabel: string;
};

export type WeeklyEventTemplate = {
    title: string;
    summary: string;
    cadence: string;
    ctaLabel: string;
    ctaHref: string;
};

const countBy = (values: string[]) => {
    const map = new Map<string, number>();
    for (const value of values) {
        map.set(value, (map.get(value) ?? 0) + 1);
    }
    return map;
};

const findTop = (map: Map<string, number>) => {
    let topKey: string | null = null;
    let topCount = 0;
    for (const [key, count] of map.entries()) {
        if (count > topCount) {
            topKey = key;
            topCount = count;
        }
    }
    return { key: topKey, count: topCount };
};

const resolveTierLabel = (
    score: number
): "Legend" | "Elite" | "Rising" | "Starter" => {
    if (score >= 12) return "Legend";
    if (score >= 6) return "Elite";
    if (score >= 2) return "Rising";
    return "Starter";
};

const formatCountLabel = (count: number, noun: string) =>
    `${count} ${noun}${count === 1 ? "" : "s"}`;

const resolveUserSummary = async (userId: string | null) => {
    if (!userId) {
        return {
            userId: null,
            userLabel: "No winner yet",
            username: null,
            avatarUrl: null,
            profileHref: "/marketplace",
            infoLine: "Spotlight opens after the first qualified action.",
        };
    }
    try {
        const user =
            container.client.users.cache.get(userId) ??
            (await container.client.users.fetch(userId));
        if (!user) {
            return {
                userId,
                userLabel: userId,
                username: null,
                avatarUrl: null,
                profileHref: "/marketplace",
                infoLine: "Discord profile unavailable.",
            };
        }

        const displayLabel = user.globalName?.trim() || user.username;
        const handle =
            user.discriminator && user.discriminator !== "0"
                ? `${user.username}#${user.discriminator}`
                : `@${user.username}`;

        return {
            userId,
            userLabel: displayLabel,
            username: user.username,
            avatarUrl: user.displayAvatarURL({ size: 128 }),
            profileHref: `/marketplace?search=${encodeURIComponent(user.username)}`,
            infoLine: handle,
        };
    } catch {
        return {
            userId,
            userLabel: userId,
            username: null,
            avatarUrl: null,
            profileHref: "/marketplace",
            infoLine: "Discord profile unavailable.",
        };
    }
};

const buildGrowthWinner = (
    current: Map<string, number>,
    previous: Map<string, number>
) => {
    const keys = new Set<string>([
        ...Array.from(current.keys()),
        ...Array.from(previous.keys()),
    ]);
    let winnerId: string | null = null;
    let winnerGrowth = -Infinity;
    let winnerCurrent = 0;
    for (const key of keys) {
        const currentCount = current.get(key) ?? 0;
        const previousCount = previous.get(key) ?? 0;
        const growth = currentCount - previousCount;
        if (growth > winnerGrowth) {
            winnerId = key;
            winnerGrowth = growth;
            winnerCurrent = currentCount;
        }
    }

    if (!winnerId) {
        return { winnerId: null, growth: 0, currentCount: 0 };
    }
    return { winnerId, growth: winnerGrowth, currentCount: winnerCurrent };
};

export const getExperimentalMarketplaceBadges = async (): Promise<
    ExperimentalBadgeSpotlight[]
> => {
    const now = new Date();
    const weekStart = new Date(now.getTime() - WEEK_MS);
    const previousWeekStart = new Date(weekStart.getTime() - WEEK_MS);

    const [currentWeekPosts, previousWeekPosts, sales, weeklyPurchases] =
        await Promise.all([
            Prisma.marketplacePost.findMany({
                where: appendVisibleGuildFieldFilters({
                    post_status: "Approved",
                    post_category: "for-hire",
                    createdAt: { gte: weekStart },
                }, ["guildId", "sourceGuildId"]) as any,
                select: { author_id: true },
            }),
            Prisma.marketplacePost.findMany({
                where: appendVisibleGuildFieldFilters({
                    post_status: "Approved",
                    post_category: "for-hire",
                    createdAt: { gte: previousWeekStart, lt: weekStart },
                }, ["guildId", "sourceGuildId"]) as any,
                select: { author_id: true },
            }),
            Prisma.assetPurchase.findMany({
                where: {
                    status: {
                        in: ["HELD", "RELEASED"],
                    },
                },
                select: { sellerId: true },
            }),
            Prisma.assetPurchase.findMany({
                where: {
                    status: {
                        in: ["HELD", "RELEASED"],
                    },
                    createdAt: { gte: weekStart },
                },
                select: { buyerId: true },
            }),
        ]);

    const currentCounts = countBy(
        currentWeekPosts.map((post) => post.author_id).filter(Boolean)
    );
    const previousCounts = countBy(
        previousWeekPosts.map((post) => post.author_id).filter(Boolean)
    );
    const salesCounts = countBy(
        sales.map((entry) => entry.sellerId).filter(Boolean)
    );
    const buyerCounts = countBy(
        weeklyPurchases.map((entry) => entry.buyerId).filter(Boolean)
    );

    const topSeller = findTop(currentCounts);
    const growth = buildGrowthWinner(currentCounts, previousCounts);
    const eliteVendor = findTop(salesCounts);
    const powerBuyer = findTop(buyerCounts);

    const [topSellerUser, growthUser, eliteVendorUser, powerBuyerUser] =
        await Promise.all([
            resolveUserSummary(topSeller.key),
            resolveUserSummary(growth.winnerId),
            resolveUserSummary(eliteVendor.key),
            resolveUserSummary(powerBuyer.key),
        ]);

    return [
        {
            key: "top_seller",
            title: "Top Seller of the Week",
            badgeLabel: "🥇 Top Seller of the Week",
            userId: topSellerUser.userId,
            userLabel: topSellerUser.userLabel,
            metricLabel: `${topSeller.count} approved for-hire listing${
                topSeller.count === 1 ? "" : "s"
            }`,
            winner: topSellerUser,
            score: topSeller.count,
            tierLabel: resolveTierLabel(topSeller.count),
            momentumLabel:
                topSeller.count > 0
                    ? `+${topSeller.count * 15} XP seller momentum`
                    : "No momentum score yet",
            spotlightLabel:
                topSeller.count > 0
                    ? `Published ${formatCountLabel(topSeller.count, "listing")} this week`
                    : "Publish first listing this week to claim this badge",
        },
        {
            key: "fastest_growth",
            title: "Fastest Growing Creator",
            badgeLabel: "🔥 Fastest Growing Creator",
            userId: growthUser.userId,
            userLabel: growthUser.userLabel,
            metricLabel:
                growth.growth > 0
                    ? `+${growth.growth} listing${
                          growth.growth === 1 ? "" : "s"
                      } this week`
                    : `${growth.currentCount} listing${
                          growth.currentCount === 1 ? "" : "s"
                      } this week`,
            winner: growthUser,
            score: Math.max(growth.growth, growth.currentCount),
            tierLabel: resolveTierLabel(Math.max(growth.growth, growth.currentCount)),
            momentumLabel:
                growth.growth > 0
                    ? `+${growth.growth * 20} XP growth combo`
                    : "No growth combo yet",
            spotlightLabel:
                growth.growth > 0
                    ? `Improved by ${formatCountLabel(growth.growth, "listing")} week-over-week`
                    : `Current pace: ${formatCountLabel(growth.currentCount, "listing")} this week`,
        },
        {
            key: "elite_vendor",
            title: "Verified Elite Vendor",
            badgeLabel: "💎 Verified Elite Vendor",
            userId: eliteVendorUser.userId,
            userLabel: eliteVendorUser.userLabel,
            metricLabel: `${eliteVendor.count} protected sale${
                eliteVendor.count === 1 ? "" : "s"
            }`,
            winner: eliteVendorUser,
            score: eliteVendor.count,
            tierLabel: resolveTierLabel(eliteVendor.count),
            momentumLabel:
                eliteVendor.count > 0
                    ? `+${eliteVendor.count * 12} XP trust score`
                    : "No trust score yet",
            spotlightLabel:
                eliteVendor.count > 0
                    ? `${formatCountLabel(eliteVendor.count, "protected sale")} completed`
                    : "Complete protected sales to unlock this badge",
        },
        {
            key: "power_buyer",
            title: "Power Buyer Badge",
            badgeLabel: "🛒 Power Buyer Badge",
            userId: powerBuyerUser.userId,
            userLabel: powerBuyerUser.userLabel,
            metricLabel: `${powerBuyer.count} purchase${
                powerBuyer.count === 1 ? "" : "s"
            } this week`,
            winner: powerBuyerUser,
            score: powerBuyer.count,
            tierLabel: resolveTierLabel(powerBuyer.count),
            momentumLabel:
                powerBuyer.count > 0
                    ? `+${powerBuyer.count * 10} XP buyer streak`
                    : "No buyer streak yet",
            spotlightLabel:
                powerBuyer.count > 0
                    ? `${formatCountLabel(powerBuyer.count, "purchase")} this week`
                    : "First purchase this week unlocks the spotlight",
        },
    ];
};

export const getExperimentalWeeklyEventTemplates = (): WeeklyEventTemplate[] => [
    {
        title: "Asset Drop Friday",
        summary:
            "Creators drop new assets every Friday with featured slots for top quality releases.",
        cadence: "Weekly - Friday",
        ctaLabel: "Schedule in Activities",
        ctaHref: "/activities",
    },
    {
        title: "Flash Commission Hour",
        summary:
            "One-hour hiring sprint for fast commissions and instant matching with available developers.",
        cadence: "Weekly - Wednesday",
        ctaLabel: "Create Event",
        ctaHref: "/activities",
    },
    {
        title: "Theme Creation Week",
        summary:
            "Weekly build themes that push creators to publish fresh listings and portfolio updates.",
        cadence: "Weekly",
        ctaLabel: "Launch Theme Event",
        ctaHref: "/activities",
    },
    {
        title: "$50 Sponsored Creator Challenge",
        summary:
            "Cash-backed challenge to reward creators that ship the best themed entry for the week.",
        cadence: "Weekly Spotlight",
        ctaLabel: "Open Event Panel",
        ctaHref: "/activities",
    },
];
