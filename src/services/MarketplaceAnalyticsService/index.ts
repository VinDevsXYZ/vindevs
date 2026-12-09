import { Prisma } from "@/utils/prisma";
import { getPremiumState } from "@/services/PremiumService";
import { fetchMarketplaceSignals } from "@/services/MarketplaceSignalService";

const DAY_MS = 24 * 60 * 60 * 1000;
const RANGE_DAYS = 30;

type MetricKey = "views" | "clicks" | "saves" | "responses" | "deals";

type SignalRow = {
    postId: string;
    actorId?: string | null;
    sessionKey?: string | null;
    signalType: string;
    metadata?: Record<string, unknown> | null;
    createdAt: Date | string;
};

const METRIC_BY_SIGNAL: Record<string, MetricKey | undefined> = {
    VIEW: "views",
    CLICK: "clicks",
    SAVE: "saves",
    RESPONSE: "responses",
    DEAL_COMPLETED: "deals",
};

const emptyMetrics = () => ({
    views: 0,
    clicks: 0,
    saves: 0,
    responses: 0,
    deals: 0,
});

const percent = (numerator: number, denominator: number) =>
    denominator > 0 ? Math.round((numerator / denominator) * 1000) / 10 : 0;

const change = (current: number, previous: number) =>
    previous > 0
        ? Math.round(((current - previous) / previous) * 1000) / 10
        : current > 0
          ? 100
          : 0;

const dateKey = (value: Date | string) => {
    const date = value instanceof Date ? value : new Date(value);
    return date.toISOString().slice(0, 10);
};

const labelForSignal = (signal: SignalRow) => {
    const action =
        signal.metadata && typeof signal.metadata.action === "string"
            ? signal.metadata.action.replace(/[_-]+/g, " ")
            : "";
    return action ? `${signal.signalType} - ${action}` : signal.signalType;
};

export const getMarketplaceAnalytics = async (userId: string) => {
    const now = new Date();
    const currentStart = new Date(now.getTime() - RANGE_DAYS * DAY_MS);
    const previousStart = new Date(currentStart.getTime() - RANGE_DAYS * DAY_MS);

    const [premium, posts, signals] = await Promise.all([
        getPremiumState(userId).catch(() => ({ active: false, tier: "FREE", expiresAt: null })),
        Prisma.marketplacePost.findMany({
            where: { author_id: userId },
            orderBy: [{ updatedAt: "desc" }],
            select: {
                post_id: true,
                post_title: true,
                post_status: true,
                viewCount: true,
                saveCount: true,
                responseCount: true,
                dealCount: true,
                updatedAt: true,
            },
        }).catch(() => []),
        fetchMarketplaceSignals({
            filter: { ownerId: userId, createdAt: { gte: previousStart } },
            limit: 10_000,
        }).catch(() => []),
    ]);

    const current = emptyMetrics();
    const previous = emptyMetrics();
    const daily = new Map<string, ReturnType<typeof emptyMetrics>>();
    const listingMetrics = new Map<string, ReturnType<typeof emptyMetrics>>();
    const clickActions = new Map<string, number>();
    const sources = new Map<string, number>();
    const uniqueViewers = new Set<string>();

    for (let offset = RANGE_DAYS - 1; offset >= 0; offset -= 1) {
        daily.set(dateKey(new Date(now.getTime() - offset * DAY_MS)), emptyMetrics());
    }

    for (const signal of signals as SignalRow[]) {
        const metric = METRIC_BY_SIGNAL[signal.signalType];
        if (!metric) continue;
        const createdAt = new Date(signal.createdAt);
        const target = createdAt >= currentStart ? current : previous;
        target[metric] += 1;

        if (createdAt >= currentStart) {
            const bucket = daily.get(dateKey(createdAt));
            if (bucket) bucket[metric] += 1;
            const listing = listingMetrics.get(signal.postId) ?? emptyMetrics();
            listing[metric] += 1;
            listingMetrics.set(signal.postId, listing);

            if (signal.signalType === "VIEW") {
                uniqueViewers.add(signal.actorId || signal.sessionKey || `signal:${signal.postId}:${createdAt.getTime()}`);
            }
            if (signal.signalType === "CLICK") {
                const action =
                    signal.metadata && typeof signal.metadata.action === "string"
                        ? signal.metadata.action
                        : "unknown";
                const source =
                    signal.metadata && typeof signal.metadata.source === "string"
                        ? signal.metadata.source
                        : "marketplace";
                clickActions.set(action, (clickActions.get(action) ?? 0) + 1);
                sources.set(source, (sources.get(source) ?? 0) + 1);
            }
        }
    }

    const postById = new Map(posts.map((post) => [post.post_id, post]));
    const topListings = Array.from(listingMetrics.entries())
        .map(([postId, metrics]) => {
            const post = postById.get(postId);
            return {
                id: postId,
                title: post?.post_title ?? "Untitled listing",
                status: post?.post_status ?? "Unknown",
                ...metrics,
                clickThroughRate: percent(metrics.clicks, metrics.views),
                responseRate: percent(metrics.responses, metrics.views),
            };
        })
        .sort((a, b) => b.responses * 8 + b.clicks * 3 + b.views - (a.responses * 8 + a.clicks * 3 + a.views))
        .slice(0, 8);

    const sortBreakdown = (map: Map<string, number>) =>
        Array.from(map.entries())
            .map(([label, count]) => ({ label, count }))
            .sort((a, b) => b.count - a.count);

    return {
        premium,
        rangeDays: RANGE_DAYS,
        generatedAt: now,
        summary: {
            ...current,
            uniqueViewers: uniqueViewers.size,
            clickThroughRate: percent(current.clicks, current.views),
            responseRate: percent(current.responses, current.views),
            dealRate: percent(current.deals, current.responses),
        },
        changes: {
            views: change(current.views, previous.views),
            clicks: change(current.clicks, previous.clicks),
            saves: change(current.saves, previous.saves),
            responses: change(current.responses, previous.responses),
            deals: change(current.deals, previous.deals),
        },
        previous,
        daily: Array.from(daily.entries()).map(([date, metrics]) => ({ date, ...metrics })),
        topListings,
        clickActions: sortBreakdown(clickActions),
        sources: sortBreakdown(sources),
        recentActivity: (signals as SignalRow[])
            .filter((signal) => new Date(signal.createdAt) >= currentStart)
            .slice(0, 20)
            .map((signal) => ({
                postId: signal.postId,
                postTitle: postById.get(signal.postId)?.post_title ?? "Untitled listing",
                label: labelForSignal(signal),
                createdAt: signal.createdAt,
            })),
        lifetime: {
            listings: posts.length,
            approvedListings: posts.filter((post) => post.post_status === "Approved").length,
            views: posts.reduce((sum, post) => sum + (post.viewCount ?? 0), 0),
            saves: posts.reduce((sum, post) => sum + (post.saveCount ?? 0), 0),
            responses: posts.reduce((sum, post) => sum + (post.responseCount ?? 0), 0),
            deals: posts.reduce((sum, post) => sum + (post.dealCount ?? 0), 0),
        },
    };
};
