import type { Express, Request } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@/utils/prisma";
import { sanitizeTrackedPath } from "@/utils/trackedPath";

const DAY_MS = 24 * 60 * 60 * 1000;
const ONLINE_WINDOW_MS = 5 * 60 * 1000;
const ACTIVITY_LIMIT = 120;
const prismaAny = Prisma as any;
const processStartedAt = new Date(Date.now() - process.uptime() * 1000);
const version =
    process.env.APP_VERSION ?? process.env.npm_package_version ?? "2.1.0";
const releaseId = `${version}:${processStartedAt.toISOString()}`;

type Presence = {
    key: string;
    userId: string | null;
    label: string;
    path: string;
    lastSeenAt: Date;
};

type Activity = {
    method: string;
    path: string;
    label: string;
    userId: string | null;
    createdAt: Date;
};

const presence = new Map<string, Presence>();
const activity: Activity[] = [];
let releaseObserved = false;

const cleanPresence = () => {
    const threshold = Date.now() - ONLINE_WINDOW_MS;
    for (const [key, entry] of presence.entries()) {
        if (entry.lastSeenAt.getTime() < threshold) presence.delete(key);
    }
};

const recordRequest = (req: Request) => {
    if (
        req.path.startsWith("/assets/") ||
        req.path.startsWith("/ux/") ||
        req.path.startsWith("/vendor/")
    ) {
        return;
    }
    const session = resolveSessionFromRequest(req);
    const userId = session?.user?.id ?? null;
    const forwarded = req.headers["x-forwarded-for"];
    const anonymousKey = Array.isArray(forwarded)
        ? forwarded[0]
        : forwarded || req.ip || "anonymous";
    const key = userId ? `user:${userId}` : `anon:${anonymousKey}`;
    const label = session?.user?.username ?? "Anonymous visitor";
    const now = new Date();
    // Both of these are operator-visible records of the path, so the proposal
    // bearer token is stripped first: /proposals/<token> is read + accept
    // authority, and that route promises the token is never surfaced this way.
    const trackedPath = sanitizeTrackedPath(req.path);
    presence.set(key, { key, userId, label, path: trackedPath, lastSeenAt: now });
    activity.unshift({
        method: req.method,
        path: trackedPath,
        label,
        userId,
        createdAt: now,
    });
    if (activity.length > ACTIVITY_LIMIT) activity.length = ACTIVITY_LIMIT;
    cleanPresence();
};

export const installOperationalAnalyticsMiddleware = (app: Express) => {
    app.use((req, _res, next) => {
        recordRequest(req);
        if (!releaseObserved) {
            releaseObserved = true;
            void getOperationalAnalytics().catch(() => {
                releaseObserved = false;
            });
        }
        next();
    });
};

const snapshotTotals = async () => {
    const [users, listings, approvedListings, portfolios, assets, purchases] =
        await Promise.all([
            Prisma.userProfile.count().catch(() => 0),
            Prisma.marketplacePost.count().catch(() => 0),
            Prisma.marketplacePost
                .count({ where: { post_status: "Approved" } })
                .catch(() => 0),
            Prisma.portfolio.count().catch(() => 0),
            Prisma.assetListing.count().catch(() => 0),
            Prisma.assetPurchase.count().catch(() => 0),
        ]);
    return { users, listings, approvedListings, portfolios, assets, purchases };
};

// Persisted via the OperationalRelease model delegate (NOT $runCommandRaw):
// in VinDB local-only mode raw Mongo commands are silently skipped, which used
// to drop every release observation.
const ensureRelease = async (
    totals: Awaited<ReturnType<typeof snapshotTotals>>,
) => {
    const now = new Date();
    await prismaAny.operationalRelease.upsert({
        where: { id: releaseId },
        update: { lastObservedAt: now, lastMetrics: totals },
        create: {
            id: releaseId,
            version,
            startedAt: processStartedAt,
            firstObservedAt: now,
            lastObservedAt: now,
            baseline: totals,
            lastMetrics: totals,
        },
    });
    return prismaAny.operationalRelease.findMany({
        orderBy: { startedAt: "desc" },
        take: 12,
    });
};

const percentChange = (current: number, previous: number) =>
    previous > 0
        ? Math.round(((current - previous) / previous) * 1000) / 10
        : current > 0
          ? 100
          : 0;

const summarizeSignals = async (start: Date, end?: Date | null) => {
    const createdAt = {
        gte: start,
        ...(end ? { lt: end } : {}),
    };
    const countType = (type: string) =>
        prismaAny.marketplaceSignal
            .count({ where: { signalType: type, createdAt } })
            .then((value: unknown) => Number(value ?? 0))
            .catch(() => 0);

    const [views, clicks, responses, deals] = await Promise.all([
        countType("VIEW"),
        countType("CLICK"),
        countType("RESPONSE"),
        countType("DEAL_COMPLETED"),
    ]);

    return { views, clicks, responses, deals };
};

const summarizePostCounters = async (since: Date, until?: Date | null) => {
    const windowFilter = {
        gte: since,
        ...(until ? { lt: until } : {}),
    };
    const sum = await Prisma.marketplacePost
        .aggregate({
            where: {
                OR: [
                    { lastActivityAt: windowFilter },
                    { updatedAt: windowFilter },
                ],
            },
            _sum: {
                viewCount: true,
                clickCount: true,
                responseCount: true,
                dealCount: true,
            },
        })
        .catch(() => null);
    const counters = (sum?._sum ?? {}) as Record<string, unknown>;

    return {
        views: Number(counters.viewCount ?? 0),
        clicks: Number(counters.clickCount ?? 0),
        responses: Number(counters.responseCount ?? 0),
        deals: Number(counters.dealCount ?? 0),
    };
};

const mergeSignalSummary = (
    primary: Awaited<ReturnType<typeof summarizeSignals>>,
    fallback: Awaited<ReturnType<typeof summarizePostCounters>>,
) => ({
    views: Math.max(primary.views, fallback.views),
    clicks: Math.max(primary.clicks, fallback.clicks),
    responses: Math.max(primary.responses, fallback.responses),
    deals: Math.max(primary.deals, fallback.deals),
});

export const getOperationalAnalytics = async () => {
    cleanPresence();
    const now = new Date();
    const currentStart = new Date(now.getTime() - 30 * DAY_MS);
    const previousStart = new Date(currentStart.getTime() - 30 * DAY_MS);
    const [
        totals,
        currentSignals,
        previousSignals,
        currentPostCounters,
        previousPostCounters,
    ] = await Promise.all([
        snapshotTotals(),
        summarizeSignals(currentStart),
        summarizeSignals(previousStart, currentStart),
        summarizePostCounters(currentStart),
        summarizePostCounters(previousStart, currentStart),
    ]);
    const releases = await ensureRelease(totals).catch(() => []);
    const signalSummary = mergeSignalSummary(
        currentSignals,
        currentPostCounters,
    );
    const previousSummary = mergeSignalSummary(
        previousSignals,
        previousPostCounters,
    );
    const online = Array.from(presence.values()).sort(
        (a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime(),
    );

    return {
        generatedAt: now,
        process: {
            version,
            startedAt: processStartedAt,
            uptimeSeconds: Math.floor(process.uptime()),
            releaseId,
        },
        totals,
        online: {
            total: online.length,
            authenticated: online.filter((entry) => entry.userId).length,
            anonymous: online.filter((entry) => !entry.userId).length,
            users: online.slice(0, 20),
        },
        activity: activity.slice(0, 40),
        signals: signalSummary,
        changes: {
            views: percentChange(signalSummary.views, previousSummary.views),
            clicks: percentChange(signalSummary.clicks, previousSummary.clicks),
            responses: percentChange(
                signalSummary.responses,
                previousSummary.responses,
            ),
            deals: percentChange(signalSummary.deals, previousSummary.deals),
        },
        releases: releases.map((release: any, index: number) => {
            const previousRelease = releases[index + 1];
            const previousMetrics = previousRelease?.lastMetrics ?? {};
            const lastMetrics = release.lastMetrics ?? {};
            return {
                id: String(release.id),
                version: String(release.version ?? "unknown"),
                startedAt: release.startedAt,
                lastObservedAt: release.lastObservedAt,
                impact: {
                    users:
                        (lastMetrics.users ?? 0) - (previousMetrics.users ?? 0),
                    listings:
                        (lastMetrics.listings ?? 0) -
                        (previousMetrics.listings ?? 0),
                    portfolios:
                        (lastMetrics.portfolios ?? 0) -
                        (previousMetrics.portfolios ?? 0),
                    purchases:
                        (lastMetrics.purchases ?? 0) -
                        (previousMetrics.purchases ?? 0),
                },
            };
        }),
    };
};
