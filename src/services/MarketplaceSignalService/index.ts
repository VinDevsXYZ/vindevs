import { Prisma } from "@/utils/prisma";
import { getPremiumState } from "@/services/PremiumService";
import { getUserFeaturePreference } from "@/services/FeaturePreferenceService";
import {
    getSkillRoleLabel,
    resolveSkillRoleKey,
    userHasSkillRole,
} from "@/services/SkillRoleService";
import { recordMarketplaceHistory } from "@/services/MarketplaceService/userData";
import {
    appendVisibleGuildFieldFilters,
    isHiddenGuildScopedRecord,
} from "@/services/GuildVisibilityService";
import { MIDDLEMAN_PLATFORM_FEE_PERCENT } from "@/services/MiddlemanService/policy";

export type MarketplaceSignalType =
    | "VIEW"
    | "CLICK"
    | "SAVE"
    | "RESPONSE"
    | "MATCH_YES"
    | "MATCH_NO"
    | "LINKED_CASE"
    | "CHECKOUT_STARTED"
    | "DEAL_COMPLETED"
    | "REWARD_SHOWN";

export type MarketplaceMatchResponse = "YES" | "NO" | "HIDE";

// Persistence goes through the model delegates (NOT $runCommandRaw): in VinDB
// local-only mode raw Mongo commands are silently skipped, which used to make
// signals/boosts/match responses report success while persisting nothing.
const prismaAny = Prisma as any;

const POST_SIGNAL_STATE_SELECT = {
    viewCount: true,
    clickCount: true,
    saveCount: true,
    responseCount: true,
    dealCount: true,
    lastActivityAt: true,
    boostedUntil: true,
    boostTier: true,
    boostSource: true,
} as const;

const VIEW_DEDUPE_MS = 30 * 60 * 1000;
const SIGNAL_DEDUPE_MS = 60 * 1000;
const BOOST_DURATIONS: Record<string, number> = {
    standard: 24 * 60 * 60 * 1000,
    priority: 3 * 24 * 60 * 60 * 1000,
};
const BOOST_COSTS: Record<string, number> = {
    standard: 25,
    priority: 60,
};

const clampSessionKey = (value: string | null | undefined) =>
    value ? value.trim().slice(0, 160) : null;

const signalCounterUpdate = (signalType: MarketplaceSignalType) => {
    if (signalType === "VIEW") return { viewCount: { increment: 1 } };
    if (signalType === "CLICK") return { clickCount: { increment: 1 } };
    if (signalType === "SAVE") return { saveCount: { increment: 1 } };
    if (signalType === "RESPONSE") {
        return { responseCount: { increment: 1 } };
    }
    if (signalType === "DEAL_COMPLETED") return { dealCount: { increment: 1 } };
    return {};
};

const resolveSignalDedupeWindow = (signalType: MarketplaceSignalType) =>
    signalType === "VIEW"
        ? VIEW_DEDUPE_MS
        : signalType === "DEAL_COMPLETED" || signalType === "REWARD_SHOWN"
          ? 7 * 24 * 60 * 60 * 1000
          : SIGNAL_DEDUPE_MS;

const parseMoney = (value: unknown) => {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value !== "string") return null;
    const normalized = value.replace(/[$,]/g, "").trim();
    if (!normalized) return null;
    const match = normalized.match(/\d+(?:\.\d+)?/);
    if (!match) return null;
    const parsed = Number(match[0]);
    return Number.isFinite(parsed) ? parsed : null;
};

const median = (values: number[]) => {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!sorted.length) return null;
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2
        ? sorted[middle]
        : Math.round(((sorted[middle - 1] + sorted[middle]) / 2) * 100) / 100;
};

const clampPercent = (value: number) =>
    Math.max(0, Math.min(100, Math.round(value * 10) / 10));

const formatUsdRange = (low: number, high: number) =>
    `$${Math.round(low).toLocaleString("en-US")}-$${Math.round(high).toLocaleString("en-US")}`;

const buildMarketplaceIntelligence = async (post: {
    post_id: string;
    post_category?: string | null;
    post_role?: string | null;
    payment_usd?: string | null;
    payment_robux?: string | null;
}) => {
    const where = appendVisibleGuildFieldFilters(
        {
            post_status: "Approved",
            post_id: { not: post.post_id },
            ...(post.post_role ? { post_role: post.post_role } : {}),
            ...(post.post_category ? { post_category: post.post_category } : {}),
        },
        ["guildId", "sourceGuildId"]
    ) as any;
    const [similarPosts, linkedCases] = await Promise.all([
        prismaAny.marketplacePost
            .findMany({
                where,
                orderBy: { createdAt: "desc" },
                take: 50,
                select: {
                    payment_usd: true,
                    payment_robux: true,
                    responseCount: true,
                    dealCount: true,
                    viewCount: true,
                },
            })
            .catch(() => []),
        prismaAny.middlemanCase
            .findMany({
                where: {
                    messages: {
                        some: {
                            content: {
                                contains: post.post_id,
                            },
                        },
                    },
                },
                take: 50,
                select: {
                    status: true,
                    paymentStatus: true,
                    paymentAmountUsd: true,
                },
            })
            .catch(() => []),
    ]);

    const similarUsd = similarPosts
        .map((candidate: any) => parseMoney(candidate.payment_usd))
        .filter((value: number | null): value is number => value !== null && value > 0);
    const similarRobux = similarPosts
        .map((candidate: any) => parseMoney(candidate.payment_robux))
        .filter((value: number | null): value is number => value !== null && value > 0);
    const completedUsd = linkedCases
        .filter((entry: any) => String(entry.status).toUpperCase() === "COMPLETED")
        .map((entry: any) => Number(entry.paymentAmountUsd))
        .filter((value: number) => Number.isFinite(value) && value > 0);
    const budgetUsd = parseMoney(post.payment_usd);
    const avgSimilarUsd = median([...similarUsd, ...completedUsd]);
    const avgSimilarRobux = median(similarRobux);
    const budgetBasis = budgetUsd ?? avgSimilarUsd ?? (avgSimilarRobux ? avgSimilarRobux * 0.0035 : null);
    const recommendedEscrowUsd = budgetBasis
        ? Math.max(10, Math.round(budgetBasis * (1 + MIDDLEMAN_PLATFORM_FEE_PERCENT / 100)))
        : null;
    const suggestedBudgetRangeUsd = budgetBasis
        ? {
              low: Math.max(10, Math.round(budgetBasis * 0.85)),
              high: Math.max(10, Math.round(budgetBasis * 1.18)),
          }
        : null;
    const disputed = linkedCases.filter((entry: any) => {
        const paymentStatus = String(entry.paymentStatus ?? "").toUpperCase();
        const status = String(entry.status ?? "").toUpperCase();
        return paymentStatus.includes("DISPUT") || status.includes("DISPUT");
    }).length;
    const disputeRate = linkedCases.length ? clampPercent((disputed / linkedCases.length) * 100) : 0;
    const responseCounts = similarPosts.reduce(
        (sum: { views: number; responses: number; deals: number }, entry: any) => ({
            views: sum.views + Number(entry.viewCount ?? 0),
            responses: sum.responses + Number(entry.responseCount ?? 0),
            deals: sum.deals + Number(entry.dealCount ?? 0),
        }),
        { views: 0, responses: 0, deals: 0 }
    );
    const responseRate = responseCounts.views
        ? clampPercent((responseCounts.responses / responseCounts.views) * 100)
        : 0;
    const dealRate = responseCounts.responses
        ? clampPercent((responseCounts.deals / responseCounts.responses) * 100)
        : 0;
    const confidence =
        similarPosts.length >= 20 || linkedCases.length >= 8
            ? "high"
            : similarPosts.length >= 6 || linkedCases.length >= 2
              ? "medium"
              : "low";

    return {
        confidence,
        sampleSize: {
            similarPosts: similarPosts.length,
            linkedCases: linkedCases.length,
            completedCases: completedUsd.length,
        },
        suggestedBudget: suggestedBudgetRangeUsd
            ? {
                  usdLow: suggestedBudgetRangeUsd.low,
                  usdHigh: suggestedBudgetRangeUsd.high,
                  label: formatUsdRange(suggestedBudgetRangeUsd.low, suggestedBudgetRangeUsd.high),
              }
            : null,
        avgSimilar: {
            usd: avgSimilarUsd,
            robux: avgSimilarRobux,
            label: avgSimilarUsd
                ? `$${Math.round(avgSimilarUsd).toLocaleString("en-US")}`
                : avgSimilarRobux
                  ? `${Math.round(avgSimilarRobux).toLocaleString("en-US")} R$`
                  : "Not enough history",
        },
        disputeRate,
        responseRate,
        dealRate,
        recommendedEscrow: recommendedEscrowUsd
            ? {
                  usd: recommendedEscrowUsd,
                  label: `$${recommendedEscrowUsd.toLocaleString("en-US")}`,
                  platformFeePercent: MIDDLEMAN_PLATFORM_FEE_PERCENT,
              }
            : null,
        recommendation:
            disputeRate >= 12
                ? "Use smaller milestones and require delivery evidence before each release."
                : responseRate >= 8
                  ? "Healthy demand. Keep the first milestone narrow and fund it before work starts."
                  : "Use a clear scope, proof links, and a first milestone to reduce negotiation drag.",
    };
};

export type MarketplaceSignalState = {
    viewCount: number;
    clickCount: number;
    saveCount: number;
    responseCount: number;
    dealCount: number;
    lastActivityAt: Date | null;
    boostedUntil: Date | null;
    boostTier: string | null;
    boostSource: string | null;
};

const toSignalState = (row: Record<string, any> | null): MarketplaceSignalState => ({
    viewCount: row?.viewCount ?? 0,
    clickCount: row?.clickCount ?? 0,
    saveCount: row?.saveCount ?? 0,
    responseCount: row?.responseCount ?? 0,
    dealCount: row?.dealCount ?? 0,
    lastActivityAt: row?.lastActivityAt ? new Date(row.lastActivityAt) : null,
    boostedUntil: row?.boostedUntil ? new Date(row.boostedUntil) : null,
    boostTier: row?.boostTier ?? null,
    boostSource: row?.boostSource ?? null,
});

export const fetchMarketplaceSignalState = async (
    postId: string
): Promise<MarketplaceSignalState> => {
    const row = await prismaAny.marketplacePost
        .findUnique({
            where: { post_id: postId },
            select: POST_SIGNAL_STATE_SELECT,
        })
        .catch(() => null);
    return toSignalState(row);
};

export const fetchMarketplaceSignalStateMap = async (postIds: string[]) => {
    const map = new Map<string, MarketplaceSignalState>();
    const uniqueIds = Array.from(new Set(postIds.filter(Boolean)));
    if (!uniqueIds.length) return map;
    const rows: any[] = await prismaAny.marketplacePost.findMany({
        where: { post_id: { in: uniqueIds } },
        select: { post_id: true, ...POST_SIGNAL_STATE_SELECT },
    });
    for (const row of rows) {
        map.set(String(row.post_id), toSignalState(row));
    }
    return map;
};

export const fetchMarketplaceSignals = async ({
    filter,
    limit = 20,
}: {
    filter: Record<string, unknown>;
    limit?: number;
}): Promise<any[]> =>
    prismaAny.marketplaceSignal.findMany({
        where: filter,
        orderBy: { createdAt: "desc" },
        take: limit,
    });

export const recordMarketplaceSignal = async ({
    postId,
    signalType,
    actorId,
    sessionKey,
    metadata,
}: {
    postId: string;
    signalType: MarketplaceSignalType;
    actorId?: string | null;
    sessionKey?: string | null;
    metadata?: Record<string, unknown> | null;
}) => {
    const post = await prismaAny.marketplacePost.findUnique({
        where: { post_id: postId },
        select: {
            post_id: true,
            author_id: true,
            post_status: true,
            guildId: true,
            sourceGuildId: true,
        },
    });
    if (!post || post.post_status !== "Approved" || isHiddenGuildScopedRecord(post)) {
        return { recorded: false, reason: "post_unavailable" as const };
    }

    if (
        (signalType === "VIEW" || signalType === "CLICK") &&
        actorId &&
        actorId === post.author_id
    ) {
        return { recorded: false, reason: "self_view" as const };
    }

    const normalizedSessionKey = clampSessionKey(sessionKey);
    const since = new Date(Date.now() - resolveSignalDedupeWindow(signalType));
    const caseId =
        metadata && typeof metadata.caseId === "string" ? metadata.caseId : null;

    if (caseId) {
        // Json-path filters are not supported by the delegate layer; fetch the
        // recent window and match the caseId in memory.
        const candidates = await prismaAny.marketplaceSignal.findMany({
            where: { postId, signalType, createdAt: { gte: since } },
            take: 100,
            select: { metadata: true },
        });
        const duplicate = candidates.some(
            (candidate: any) =>
                candidate?.metadata &&
                typeof candidate.metadata === "object" &&
                (candidate.metadata as Record<string, unknown>).caseId === caseId
        );
        if (duplicate) {
            return { recorded: false, reason: "deduped" as const };
        }
    } else if (actorId || normalizedSessionKey) {
        const existing = await prismaAny.marketplaceSignal.findFirst({
            where: {
                postId,
                signalType,
                createdAt: { gte: since },
                ...(actorId
                    ? { actorId }
                    : { sessionKey: normalizedSessionKey }),
            },
            select: { id: true },
        });
        if (existing) {
            return { recorded: false, reason: "deduped" as const };
        }
    }

    const now = new Date();
    const signal = await prismaAny.marketplaceSignal.create({
        data: {
            postId,
            ownerId: post.author_id,
            actorId: actorId ?? null,
            signalType,
            sessionKey: normalizedSessionKey,
            metadata: metadata ?? undefined,
            createdAt: now,
        },
    });

    await prismaAny.marketplacePost.update({
        where: { post_id: postId },
        data: {
            ...signalCounterUpdate(signalType),
            lastActivityAt: now,
        },
    });

    return { recorded: true, signal };
};

export const getMarketplaceInsights = async ({
    postId,
    requesterId,
}: {
    postId: string;
    requesterId?: string | null;
}) => {
    const post = await prismaAny.marketplacePost.findUnique({
        where: { post_id: postId },
        select: {
            post_id: true,
            author_id: true,
            post_category: true,
            post_role: true,
            payment_usd: true,
            payment_robux: true,
        },
    });
    if (!post) return null;
    const signalState = await fetchMarketplaceSignalState(postId);

    const isOwner = Boolean(requesterId && requesterId === post.author_id);
    const premium = requesterId
        ? await getPremiumState(requesterId).catch(() => ({ active: false }))
        : { active: false };
    const canSeePrivate = Boolean(isOwner && premium?.active);

    const recentSignals = await fetchMarketplaceSignals({
        filter: { postId },
        limit: canSeePrivate ? 30 : 8,
    });
    const views = signalState.viewCount ?? 0;
    const clicks = signalState.clickCount ?? 0;
    const saves = signalState.saveCount ?? 0;
    const responses = signalState.responseCount ?? 0;
    const deals = signalState.dealCount ?? 0;
    const toPercent = (numerator: number, denominator: number) =>
        denominator > 0 ? Math.round((numerator / denominator) * 1000) / 10 : 0;

    return {
        public: {
            postId,
            viewCount: views,
            clickCount: clicks,
            saveCount: saves,
            responseCount: responses,
            dealCount: deals,
            lastActivityAt: signalState.lastActivityAt,
            funnel: {
                viewToResponseRate: toPercent(responses, views),
                viewToClickRate: toPercent(clicks, views),
                responseToDealRate: toPercent(deals, responses),
                saveToResponseRate: toPercent(responses, saves),
            },
            boost: {
                active: signalState.boostedUntil
                    ? new Date(signalState.boostedUntil).getTime() > Date.now()
                    : false,
                boostedUntil: signalState.boostedUntil,
                tier: signalState.boostTier,
            },
            intelligence: await buildMarketplaceIntelligence(post),
            recentSignals: recentSignals.map((signal: any) => ({
                type: signal.signalType,
                createdAt: signal.createdAt,
            })),
        },
        private: canSeePrivate
            ? {
                  leads: recentSignals
                      .filter((signal: any) => Boolean(signal.actorId))
                      .map((signal: any) => ({
                          type: signal.signalType,
                          actorId: signal.actorId,
                          createdAt: signal.createdAt,
                          metadata: signal.metadata ?? null,
                      })),
                  analytics: {
                      totalSignals: recentSignals.length,
                      responseVelocity24h: recentSignals.filter((signal: any) => {
                          if (signal.signalType !== "RESPONSE") return false;
                          const createdAt = new Date(signal.createdAt).getTime();
                          return Date.now() - createdAt <= 24 * 60 * 60 * 1000;
                      }).length,
                      conversion: {
                          views,
                          clicks,
                          saves,
                          responses,
                          deals,
                          viewToResponseRate: toPercent(responses, views),
                          responseToDealRate: toPercent(deals, responses),
                      },
                  },
              }
            : null,
        premiumRequired: isOwner && !canSeePrivate,
    };
};

export const boostMarketplacePost = async ({
    postId,
    userId,
    tier = "standard",
}: {
    postId: string;
    userId: string;
    tier?: string;
}) => {
    const normalizedTier = tier in BOOST_COSTS ? tier : "standard";
    const cost = BOOST_COSTS[normalizedTier] ?? BOOST_COSTS.standard;
    const duration = BOOST_DURATIONS[normalizedTier] ?? BOOST_DURATIONS.standard;
    const post = await prismaAny.marketplacePost.findUnique({
        where: { post_id: postId },
        select: {
            post_id: true,
            author_id: true,
            post_status: true,
        },
    });
    if (!post || post.author_id !== userId || post.post_status !== "Approved") {
        throw new Error("Only the owner can boost an approved listing.");
    }

    const profile = await prismaAny.userProfile.findUnique({
        where: { discordId: userId },
        select: { vinTokensBalance: true },
    });
    if ((profile?.vinTokensBalance ?? 0) < cost) {
        throw new Error(`Boost requires ${cost} VinTokens.`);
    }

    const now = Date.now();
    const signalState = await fetchMarketplaceSignalState(postId);
    const currentBoost = signalState.boostedUntil
        ? new Date(signalState.boostedUntil).getTime()
        : 0;
    const base = Math.max(now, Number.isFinite(currentBoost) ? currentBoost : 0);
    const boostedUntil = new Date(base + duration);

    await prismaAny.userProfile.update({
        where: { discordId: userId },
        data: { vinTokensBalance: { decrement: cost } },
    });
    await prismaAny.marketplacePost.update({
        where: { post_id: postId },
        data: {
            boostedUntil,
            boostTier: normalizedTier,
            boostSource: "vintokens",
            lastActivityAt: new Date(),
        },
    });

    await recordMarketplaceHistory(userId, postId, "boosted", {
        tier: normalizedTier,
        cost,
        boostedUntil: boostedUntil.toISOString(),
    });

    return { postId, tier: normalizedTier, cost, boostedUntil };
};

export const fetchMarketplaceMatches = async (userId: string) => {
    const preference = await getUserFeaturePreference(userId).catch(() => ({
        onboardingIntent: null,
    }));
    if (preference.onboardingIntent === "buyer") {
        return [];
    }

    const hiddenPreferences = await prismaAny.marketplaceMatchPreference.findMany({
        where: { userId },
        select: { postId: true },
    });
    const hiddenPostIds = new Set(
        hiddenPreferences.map((entry: any) => entry.postId)
    );
    const candidates = await prismaAny.marketplacePost.findMany({
        where: appendVisibleGuildFieldFilters({
            post_status: "Approved",
            post_category: "hiring",
            author_id: { not: userId },
        }, ["guildId", "sourceGuildId"]) as any,
        orderBy: [
            { createdAt: "desc" },
        ],
        take: 25,
        select: {
            post_id: true,
            post_title: true,
            post_description: true,
            post_role: true,
            payment_usd: true,
            payment_robux: true,
            payment_percentage: true,
            createdAt: true,
        },
    });
    const signalMap = await fetchMarketplaceSignalStateMap(
        candidates.map((candidate: any) => candidate.post_id)
    );

    const matches = [];
    for (const post of candidates) {
        if (hiddenPostIds.has(post.post_id)) continue;
        const signalState = signalMap.get(post.post_id) ?? {
            viewCount: 0,
            saveCount: 0,
            responseCount: 0,
            boostedUntil: null,
        };
        const roleKey = post.post_role ? resolveSkillRoleKey(post.post_role) : "";
        const verifiedForRole = roleKey
            ? await userHasSkillRole(userId, roleKey).catch(() => false)
            : false;
        if (roleKey && !verifiedForRole) continue;
        matches.push({
            id: post.post_id,
            title: post.post_title ?? "Untitled hiring post",
            role: roleKey,
            roleLabel: roleKey ? getSkillRoleLabel(roleKey) : post.post_role ?? "Role",
            summary: post.post_description
                ? String(post.post_description).slice(0, 220)
                : "No summary provided.",
            payment: [post.payment_usd, post.payment_robux, post.payment_percentage]
                .filter(Boolean)
                .join(" / "),
            signals: {
                views: signalState.viewCount ?? 0,
                saves: signalState.saveCount ?? 0,
                responses: signalState.responseCount ?? 0,
            },
            boosted: signalState.boostedUntil
                ? new Date(signalState.boostedUntil).getTime() > Date.now()
                : false,
            createdAt: post.createdAt,
        });
        if (matches.length >= 10) break;
    }

    return matches;
};

export const respondToMarketplaceMatch = async ({
    userId,
    postId,
    response,
}: {
    userId: string;
    postId: string;
    response: MarketplaceMatchResponse;
}) => {
    const post = await prismaAny.marketplacePost.findUnique({
        where: { post_id: postId },
        select: {
            post_id: true,
            author_id: true,
            post_status: true,
            post_category: true,
        },
    });
    if (!post || post.post_status !== "Approved" || post.author_id === userId) {
        throw new Error("Match is no longer available.");
    }

    await prismaAny.marketplaceMatchPreference.upsert({
        where: { userId_postId: { userId, postId } },
        update: { response },
        create: { userId, postId, response },
    });

    await recordMarketplaceSignal({
        postId,
        signalType: response === "YES" ? "MATCH_YES" : "MATCH_NO",
        actorId: userId,
        metadata: { matchResponse: response },
    });

    if (response === "YES") {
        await recordMarketplaceSignal({
            postId,
            signalType: "RESPONSE",
            actorId: userId,
            metadata: { source: "match_engine" },
        });
        await recordMarketplaceHistory(userId, postId, "match_yes", {
            source: "match_engine",
        });
    }

    return { userId, postId, response };
};
