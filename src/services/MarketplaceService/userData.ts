import { Prisma } from "@utils/prisma";
import { isPremiumActive } from "@/services/PremiumService";
import { backfillMarketplaceCreatedAt } from "@/services/MarketplaceService/utils/backfillCreatedAt";
import { appendVisibleGuildFieldFilters } from "@/services/GuildVisibilityService";
import { EDITABLE_MARKETPLACE_POST_STATUSES } from "@/services/MarketplaceService/constants";
import {
    resolveMarketplaceStatus,
    type MarketplaceStatus,
} from "@/services/MarketplaceStatusService";

export type MarketplaceDashboardData = {
    draft: {
        post_id: string;
        post_status: string;
        post_title: string | null;
        post_description: string | null;
        post_category: string | null;
        post_role: string | null;
        payment_method: string | null;
        payment_usd: string | null;
        payment_robux: string | null;
        payment_percentage: string | null;
        post_thumbnail: string | null;
        portfolioUrl: string | null;
        reviewFeedback: string | null;
        reviewedAt: Date | null;
    } | null;
    posts: Array<{
        id: string;
        title: string | null;
        status: string;
        overallStatus?: MarketplaceStatus;
        category: string | null;
        role: string | null;
        updatedAt: Date | null;
        messageUrl: string | null;
    }>;
    bookmarks: Array<{
        id: string;
        postId: string;
        title: string | null;
        status: string;
        overallStatus?: MarketplaceStatus;
        category: string | null;
        role: string | null;
        messageUrl: string | null;
        createdAt: Date;
    }>;
    historyCount: number;
};

export const MARKETPLACE_HISTORY_LIMIT = 10;
export const MARKETPLACE_BOOKMARK_LIMIT = 25;
const MARKETPLACE_POST_LIMIT = 10;
const MARKETPLACE_DASHBOARD_CACHE_TTL_MS = 5_000;

const dashboardCache = new Map<
    string,
    { expiresAt: number; value: MarketplaceDashboardData }
>();
const dashboardInFlight = new Map<string, Promise<MarketplaceDashboardData>>();

const withVisibleGuildScope = (where: Record<string, unknown>) =>
    appendVisibleGuildFieldFilters(where, ["guildId", "sourceGuildId"]) as any;

export const getMarketplaceDashboardData = async (
    userId: string,
    guildId?: string | null,
    options?: {
        profile?: {
            premiumAccess?: boolean | null;
            premiumExpiresAt?: Date | null;
        } | null;
        cachePolicy?: "default" | "bypass";
    },
): Promise<MarketplaceDashboardData> => {
    void backfillMarketplaceCreatedAt();

    const cacheKey = `${userId}:${guildId ?? "*"}`;
    if (options?.cachePolicy !== "bypass") {
        const cached = dashboardCache.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) {
            return cached.value;
        }

        const existingJob = dashboardInFlight.get(cacheKey);
        if (existingJob) {
            return existingJob;
        }
    }

    const job = (async () => {
        const profile =
            options?.profile ??
            (await Prisma.userProfile.findUnique({
                where: { discordId: userId },
                select: { premiumAccess: true, premiumExpiresAt: true },
            }));
        const premiumActive = isPremiumActive(profile);

        const [draft, posts, bookmarkRows, historyCount] = await Promise.all([
            Prisma.marketplacePost.findFirst({
                where: withVisibleGuildScope({
                    author_id: userId,
                    post_status: {
                        in: [...EDITABLE_MARKETPLACE_POST_STATUSES],
                    },
                    ...(guildId ? { guildId } : {}),
                }),
                orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
                select: {
                    post_id: true,
                    post_status: true,
                    post_title: true,
                    post_description: true,
                    post_category: true,
                    post_role: true,
                    payment_method: true,
                    payment_usd: true,
                    payment_robux: true,
                    payment_percentage: true,
                    post_thumbnail: true,
                    portfolioUrl: true,
                    reviewFeedback: true,
                    reviewedAt: true,
                },
            }),
            Prisma.marketplacePost.findMany({
                where: withVisibleGuildScope({
                    author_id: userId,
                    post_status: {
                        in: [
                            "Pending",
                            "Approved",
                            "Expired",
                            "Rejected",
                            "Suspended",
                            "Archived",
                        ],
                    },
                    ...(guildId ? { guildId } : {}),
                }),
                orderBy: [{ post_id: "desc" }],
                take: MARKETPLACE_POST_LIMIT,
                select: {
                    post_id: true,
                    post_title: true,
                    post_status: true,
                    post_category: true,
                    post_role: true,
                    post_message_url: true,
                },
            }),
            Prisma.marketplaceBookmark.findMany({
                where: premiumActive ? { userId } : { userId: "__disabled__" },
                orderBy: { createdAt: "desc" },
                take: MARKETPLACE_BOOKMARK_LIMIT,
                select: {
                    id: true,
                    postId: true,
                    createdAt: true,
                },
            }),
            Prisma.marketplaceHistoryEntry.count({
                where: {
                    userId,
                },
            }),
        ]);

        const bookmarkPostIds = Array.from(
            new Set(bookmarkRows.map((row) => row.postId).filter(Boolean)),
        );

        const bookmarkPosts = await (bookmarkPostIds.length
            ? Prisma.marketplacePost.findMany({
                  where: withVisibleGuildScope({
                      post_id: { in: bookmarkPostIds },
                  }),
                  select: {
                      post_id: true,
                      post_title: true,
                      post_status: true,
                      post_category: true,
                      post_role: true,
                      post_message_url: true,
                  },
              })
            : Promise.resolve([]));
        const bookmarkPostMap = new Map(
            bookmarkPosts.map((post) => [post.post_id, post]),
        );

        // A bookmark is only an orphan when its post is genuinely gone. The
        // lookup above is guild-SCOPED, so a post that merely fell outside the
        // viewer's visible guilds (visibility config changed, viewer left the
        // guild, post moved) is absent from bookmarkPostMap while still
        // existing, deleting on that basis silently destroyed saved rows the
        // user could never get back. Confirm non-existence unscoped first.
        const missingFromScope = bookmarkRows.filter(
            (row) => !bookmarkPostMap.has(row.postId),
        );
        if (missingFromScope.length) {
            const stillExisting = await Prisma.marketplacePost
                .findMany({
                    where: {
                        post_id: {
                            in: missingFromScope.map((row) => row.postId),
                        },
                    },
                    select: { post_id: true },
                })
                .catch(() => null);
            // On a lookup failure, delete nothing, losing the row is worse
            // than carrying a stale one for another request.
            if (stillExisting) {
                const existingIds = new Set(
                    stillExisting.map((post) => post.post_id),
                );
                const deletableIds = missingFromScope
                    .filter((row) => !existingIds.has(row.postId))
                    .map((row) => row.id);
                if (deletableIds.length) {
                    Prisma.marketplaceBookmark
                        .deleteMany({ where: { id: { in: deletableIds } } })
                        .catch(() => null);
                }
            }
        }

        const result = {
            draft,
            posts: posts.map((post) => ({
                id: post.post_id,
                title: post.post_title,
                status: post.post_status,
                overallStatus: resolveMarketplaceStatus(post.post_status),
                category: post.post_category,
                role: post.post_role,
                messageUrl: post.post_message_url,
                updatedAt: null,
            })),
            bookmarks: bookmarkRows
                .map((bookmark) => {
                    const post = bookmarkPostMap.get(bookmark.postId);
                    if (!post) return null;
                    return {
                        id: bookmark.id,
                        postId: post.post_id,
                        title: post.post_title,
                        status: post.post_status,
                        overallStatus: resolveMarketplaceStatus(
                            post.post_status,
                        ),
                        category: post.post_category,
                        role: post.post_role,
                        messageUrl:
                            (post as { post_message_url?: string | null })
                                .post_message_url ?? null,
                        createdAt: bookmark.createdAt,
                    };
                })
                .filter((bookmark): bookmark is NonNullable<typeof bookmark> =>
                    Boolean(bookmark),
                ),
            historyCount,
        } satisfies MarketplaceDashboardData;

        if (options?.cachePolicy !== "bypass") {
            dashboardCache.set(cacheKey, {
                value: result,
                expiresAt: Date.now() + MARKETPLACE_DASHBOARD_CACHE_TTL_MS,
            });
        }

        return result;
    })();

    if (options?.cachePolicy === "bypass") {
        return job;
    }

    dashboardInFlight.set(cacheKey, job);
    try {
        return await job;
    } finally {
        dashboardInFlight.delete(cacheKey);
    }
};

export const recordMarketplaceHistory = async (
    userId: string,
    postId: string,
    action: string,
    metadata?: Record<string, unknown>,
) => {
    if (!userId || !postId) return;
    try {
        await Prisma.marketplaceHistoryEntry.create({
            data: {
                userId,
                postId,
                action,
                metadata: (metadata ?? null) as any,
            },
        });
        if (
            [
                "approved",
                "published",
                "reposted",
                "submitted",
                "boosted",
                "report_handled",
            ].includes(action)
        ) {
            void import("@/services/ExternalBotIntegrationService")
                .then(({ enqueueMarketplaceWebhookEvent }) =>
                    enqueueMarketplaceWebhookEvent({
                        eventType: "marketplace.post.upsert",
                        postId,
                    }),
                )
                .catch(() => undefined);
        }
        if (["removed", "rejected"].includes(action)) {
            void import("@/services/ExternalBotIntegrationService")
                .then(({ enqueueMarketplaceWebhookEvent }) =>
                    enqueueMarketplaceWebhookEvent({
                        eventType: "marketplace.post.removed",
                        postId,
                    }),
                )
                .catch(() => undefined);
        }
    } catch (error) {
        console.error("Failed to record marketplace history:", error);
    }
};

export const addMarketplaceBookmark = async (
    userId: string,
    postId: string,
) => {
    if (!userId || !postId) return false;
    try {
        await Prisma.marketplaceBookmark.upsert({
            where: {
                userId_postId: {
                    userId,
                    postId,
                },
            },
            update: {},
            create: {
                userId,
                postId,
            },
        });
        await recordMarketplaceHistory(userId, postId, "bookmarked");
        return true;
    } catch (error) {
        console.error("Failed to add bookmark:", error);
        return false;
    }
};

export const removeMarketplaceBookmark = async (
    userId: string,
    postId: string,
) => {
    if (!userId || !postId) return false;
    try {
        await Prisma.marketplaceBookmark.delete({
            where: {
                userId_postId: {
                    userId,
                    postId,
                },
            },
        });
        await recordMarketplaceHistory(userId, postId, "bookmark_removed");
        return true;
    } catch (error: any) {
        if (error?.code === "P2025") {
            return false;
        }
        console.error("Failed to remove bookmark:", error);
        return false;
    }
};

export const hasMarketplaceBookmark = async (
    userId: string,
    postId: string,
) => {
    if (!userId || !postId) return false;
    const existing = await Prisma.marketplaceBookmark.findUnique({
        where: {
            userId_postId: {
                userId,
                postId,
            },
        },
        select: { id: true },
    });
    return Boolean(existing);
};

export const hasAcceptedMarketplaceTerms = async (userId: string) => {
    if (!userId) return false;
    const profile = await Prisma.userProfile.findUnique({
        where: { discordId: userId },
        select: { marketplaceTermsAcceptedAt: true },
    });
    return Boolean(profile?.marketplaceTermsAcceptedAt);
};

export const recordMarketplaceTermsAcceptance = async (userId: string) => {
    if (!userId) return null;
    const acceptedAt = new Date();
    try {
        const result = await Prisma.userProfile.upsert({
            where: { discordId: userId },
            update: { marketplaceTermsAcceptedAt: acceptedAt },
            create: {
                discordId: userId,
                marketplaceTermsAcceptedAt: acceptedAt,
            },
            select: {
                marketplaceTermsAcceptedAt: true,
            },
        });
        return result.marketplaceTermsAcceptedAt ?? acceptedAt;
    } catch (error) {
        console.error("Failed to record marketplace terms acceptance:", error);
        return null;
    }
};
