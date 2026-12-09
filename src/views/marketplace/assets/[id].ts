import { container } from "@sapphire/framework";
import { Prisma } from "@/utils/prisma";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import { sanitizeUserText } from "@/utils/textFilter";
import { getDecorationConfig } from "@/services/ExperienceService";
import { isPremiumActive } from "@/services/PremiumService";
import { createCsrfToken } from "@/services/AuthService/csrf";
import { fetchPublicPortfolioReference } from "@/services/MarketplaceReachabilityService";
import { notifyMarketplaceView } from "@/services/UserNotificationService";
import {
    buildPublicIdentityMap,
    getMarketplaceDiscordLoginUrl,
    redactAssetListingsForPublic,
    resolveMarketplaceViewer,
    type PublicIdentity,
} from "@/services/AuthService/marketplaceAccess";
import {
    emitListingDetailView,
    emitPublicBrowse,
} from "@/services/FunnelService";
import { queryAssetListings } from "@/services/AssetMarketplaceService";
import { recordAssetView } from "@/services/AssetRecommendationService";
import { absoluteUrl } from "../../_context";
import type { ViewContext, ViewResult } from "../../_types";
import { limitPublicMarketplaceReads } from "../_publicRead";

const checkPublicLimit = limitPublicMarketplaceReads(240);

const normalizeSignedPreview = (url?: string | null) => {
    if (!url) return null;
    if (url.startsWith("/api/media/assets/previews")) {
        return signMediaPath(url);
    }
    return url;
};

const averageScore = (reviews: Array<{ score: number }>) => {
    if (!reviews.length) return null;
    const total = reviews.reduce((sum, review) => sum + review.score, 0);
    return Number((total / reviews.length).toFixed(1));
};

export const load = async (ctx: ViewContext) => {
    const session = ctx.session;
    const { sessionUser, showStaffNav } = ctx;
    const viewer = await resolveMarketplaceViewer(session);
    const detailSignInRedirect = ctx.originalUrl || "/marketplace/assets";
    if (viewer.isPublic) {
        const rateLimit = checkPublicLimit(ctx);
        if (rateLimit) return rateLimit;
    }

    const notFound = {
        kind: "error",
        status: 404,
        code: "asset_not_found",
        message: "Asset not found",
        shell: {
            title: "Asset not found",
            navActive: "/marketplace",
            sessionUser,
            showStaffNav,
        },
    } satisfies ViewResult<never>;
    const listingId = ctx.params.id;
    if (!listingId) return notFound;

    const listing = await Prisma.assetListing.findUnique({
        where: { id: listingId },
        include: {
            media: { orderBy: { order: "asc" } },
            files: true,
            buyerReviews: {
                where: { status: "PUBLISHED" },
                orderBy: { createdAt: "desc" },
            },
            comments: {
                where: { status: "PUBLISHED" },
                orderBy: { createdAt: "asc" },
                take: 200,
            },
            seller: {
                include: {
                    assetSellerLicense: true,
                },
            },
        },
    });

    const isStaff = session
        ? canManageVinDevsStaff(session.user.id) ||
          Boolean(session.staffGuilds?.length)
        : false;
    const isOwner = session?.user.id === listing?.sellerId;
    const staffAccess =
        session && listing
            ? await resolveStaffAccessSnapshot(session.user.id, {
                  guildId: listing.sourceGuildId ?? null,
              })
            : null;
    const canRemoveListing = Boolean(
        staffAccess?.isSuperuser ||
        staffAccess?.departments.some(
            (entry) =>
                entry.key === "marketplace" &&
                (entry.rank === "department_leader" ||
                    entry.rank === "team_leader" ||
                    entry.rank === "management" ||
                    entry.rank === "senior") &&
                (!entry.guildId || entry.guildId === listing?.sourceGuildId),
        ),
    );

    if (!listing || (listing.status !== "APPROVED" && !isOwner && !isStaff))
        return notFound;

    emitListingDetailView({
        ...ctx.growth,
        userId: viewer.userId,
        listingId: listing.id,
        listingKind: "asset_listing",
    });
    if (viewer.isPublic) {
        // The page renders in full for this viewer; only the buy control is
        // gated, so this is a browse, not a drop-off.
        emitPublicBrowse({
            ...ctx.growth,
            userId: viewer.userId,
            path: detailSignInRedirect,
            gate: "asset_purchase",
        });
    }

    if (session?.user.id && session.user.id !== listing.sellerId) {
        // Discovery signal: views power "Continue browsing" + "Picked for you".
        void recordAssetView(session.user.id, listing.id).catch(() => null);
        void notifyMarketplaceView({
            sellerId: listing.sellerId,
            viewerId: session.user.id,
            viewerName: session.user.globalName ?? session.user.username,
            listingTitle: listing.title,
            listingHref: `/marketplace/assets/${encodeURIComponent(listing.id)}`,
        }).catch(() => null);
    }

    const [
        purchase,
        sellerPortfolio,
        sellerListingsResult,
        similarResult,
        soldCount,
    ] = await Promise.all([
        session
            ? Prisma.assetPurchase.findFirst({
                  where: {
                      listingId: listing.id,
                      buyerId: session.user.id,
                      status: { in: ["HELD", "RELEASED"] },
                  },
                  include: {
                      buyerReview: true,
                  },
                  orderBy: { createdAt: "desc" },
              })
            : Promise.resolve(null),
        fetchPublicPortfolioReference(listing.sellerId),
        queryAssetListings({
            sellerId: listing.sellerId,
            pageSize: 9,
            sort: "popular",
        }).catch(() => null),
        listing.category
            ? queryAssetListings({
                  category: listing.category,
                  pageSize: 12,
                  sort: "popular",
              }).catch(() => null)
            : Promise.resolve(null),
        Prisma.assetPurchase
            .count({
                where: {
                    listingId: listing.id,
                    status: { in: ["HELD", "RELEASED"] },
                },
            })
            .catch(() => 0),
    ]);

    const mediaItems = listing.media ?? [];
    const heroImage = normalizeSignedPreview(
        listing.thumbnailUrl ?? mediaItems[0]?.url ?? null,
    );
    const ratingAverage = averageScore(listing.buyerReviews ?? []);
    const sellerPremium = isPremiumActive(listing.seller);
    const sellerVerified =
        listing.seller?.assetSellerLicense?.status === "APPROVED";
    const decorationId =
        (listing as { listingDecoration?: string | null }).listingDecoration ??
        listing.seller?.activeMarketplaceDecoration ??
        null;
    const decorationConfig = decorationId
        ? getDecorationConfig(decorationId)
        : null;
    const sellerInventory = Array.isArray(listing.seller?.decorationInventory)
        ? listing.seller.decorationInventory
        : [];
    const decoration =
        decorationConfig &&
        sellerInventory.includes(decorationConfig.id) &&
        (!decorationConfig.requiresPremium || sellerPremium)
            ? decorationConfig
            : null;
    const communityUserIds = Array.from(
        new Set(
            [
                ...(listing.buyerReviews ?? []).map((review) => review.buyerId),
                ...(listing.comments ?? []).map((comment) => comment.authorId),
            ].filter((id): id is string => Boolean(id)),
        ),
    );
    const communityUsers = new Map<
        string,
        { name: string; avatarUrl: string | null }
    >();
    if (viewer.isPublic) {
        // A live Discord profile carries the snowflake in its avatar URL. Public
        // viewers get the snapshot display name and no snowflake-bearing asset.
        const identities = await buildPublicIdentityMap(communityUserIds);
        for (const id of communityUserIds) {
            communityUsers.set(id, {
                name: identities.get(id)?.displayName ?? "Member",
                avatarUrl: null,
            });
        }
    } else {
        await Promise.all(
            communityUserIds.map(async (id) => {
                try {
                    // container.client is undefined on web-only boots.
                    const users = container.client?.users;
                    if (!users) throw new Error("Discord client unavailable");
                    const user = users.cache.get(id) ?? (await users.fetch(id));
                    communityUsers.set(id, {
                        name: user.globalName || user.username || "Member",
                        avatarUrl: user.displayAvatarURL({
                            size: 64,
                            extension: "png",
                        }),
                    });
                } catch {
                    communityUsers.set(id, { name: "Member", avatarUrl: null });
                }
            }),
        );
    }
    const tagSet = new Set(
        (listing.tags ?? []).map((tag) => tag.toLowerCase()),
    );
    const tagOverlap = (candidate: { tags: string[] }) =>
        candidate.tags.filter((tag) => tagSet.has(tag.toLowerCase())).length;
    const rawMoreFromSeller = (sellerListingsResult?.listings ?? [])
        .filter((entry) => entry.id !== listing.id)
        .slice(0, 8);
    const rawSimilarAssets = (similarResult?.listings ?? [])
        .filter(
            (entry) =>
                entry.id !== listing.id && entry.seller.id !== listing.sellerId,
        )
        .sort((a, b) => tagOverlap(b) - tagOverlap(a))
        .slice(0, 8);
    // Rail cards print `by <seller tag>`, so the same redaction applies here.
    const railIdentities: Map<string, PublicIdentity> = viewer.isPublic
        ? await buildPublicIdentityMap([
              ...rawMoreFromSeller.map((entry) => entry.seller?.id),
              ...rawSimilarAssets.map((entry) => entry.seller?.id),
          ])
        : new Map<string, PublicIdentity>();
    const moreFromSeller = viewer.isPublic
        ? redactAssetListingsForPublic(rawMoreFromSeller, railIdentities)
        : rawMoreFromSeller;
    const similarAssets = viewer.isPublic
        ? redactAssetListingsForPublic(rawSimilarAssets, railIdentities)
        : rawSimilarAssets;

    const authorFor = (id: string) =>
        communityUsers.get(id) ?? { name: "Member", avatarUrl: null };
    const buyerReviews = (listing.buyerReviews ?? []).map((review) => ({
        body: sanitizeUserText(review.body ?? ""),
        score: review.score,
        createdAt: review.createdAt,
        author: authorFor(review.buyerId),
    }));
    const comments = (listing.comments ?? []).map((comment) => ({
        id: comment.id,
        parentId: comment.parentId,
        body: sanitizeUserText(comment.body ?? ""),
        createdAt: comment.createdAt,
        upvotes: comment.upvotes ?? 0,
        author: authorFor(comment.authorId),
        isSeller: comment.authorId === listing.sellerId,
        hasVoted: session
            ? (comment.upvoterIds ?? []).includes(session.user.id)
            : false,
    }));
    const {
        id,
        title,
        status,
        priceUsd,
        compareAtUsd,
        tags,
        contributors,
        sku,
        assetType,
        category,
        version,
        includedItems,
        requirements,
        compatibility,
        importInstructions,
        licenseTerms,
        watermarkUrl,
        watermarkText,
        previewModelUrl,
        consentStatement,
        approvedAt,
        createdAt,
    } = listing;

    return {
        kind: "view",
        envelope: {
            shell: {
                title: title ?? "Asset",
                navActive: "/marketplace/assets",
                sessionUser,
                showStaffNav,
                seo: {
                    url: absoluteUrl(
                        ctx,
                        "/marketplace/assets/" + encodeURIComponent(id),
                    ),
                },
            },
            data: {
                listing: {
                    id,
                    title,
                    status,
                    priceUsd,
                    compareAtUsd,
                    tags,
                    contributors,
                    sku,
                    assetType,
                    category,
                    version,
                    includedItems,
                    requirements,
                    compatibility,
                    importInstructions,
                    licenseTerms,
                    watermarkUrl,
                    watermarkText,
                    previewModelUrl,
                    consentStatement,
                    approvedAt,
                    createdAt,
                    description: listing.description,
                    buyerReviews,
                    comments,
                },
                viewer: {
                    isPublic: viewer.isPublic,
                    canInteract: viewer.canInteract,
                },
                detailSignInRedirect,
                signInUrl: getMarketplaceDiscordLoginUrl(detailSignInRedirect),
                decoration,
                heroImage,
                mediaUrls: mediaItems.map((item) =>
                    normalizeSignedPreview(item.url),
                ),
                ratingAverage,
                soldCount,
                sellerPremium,
                sellerVerified,
                sellerName: sellerPortfolio?.title
                    ? sanitizeUserText(sellerPortfolio.title)
                    : "VinDevs creator",
                sellerHref:
                    sellerPortfolio?.url ||
                    (viewer.isPublic
                        ? ""
                        : "/marketplace/assets?sellerId=" +
                          encodeURIComponent(listing.sellerId)),
                sellerPortfolioUrl: sellerPortfolio?.url ?? null,
                sellerFilter: viewer.isPublic
                    ? undefined
                    : "sellerId=" + encodeURIComponent(listing.sellerId),
                moreFromSeller,
                similarAssets,
                canDiscuss: Boolean(session && listing.status === "APPROVED"),
                isOwner,
                canRemoveListing,
                purchase: purchase
                    ? {
                          id: purchase.id,
                          hasReview: Boolean(purchase.buyerReview),
                      }
                    : null,
                fileCount: listing.files?.length ?? 0,
                ...(ctx.surface === "api" && session && viewer.canInteract
                    ? { checkoutToken: createCsrfToken(session.id) }
                    : {}),
                downloads: purchase
                    ? (listing.files ?? []).map(
                          ({ id, originalName, fileName }) => ({
                              id,
                              originalName,
                              fileName,
                          }),
                      )
                    : [],
            },
        },
    } satisfies ViewResult<unknown>;
};

export type AssetDetailViewData = Extract<
    Awaited<ReturnType<typeof load>>,
    { kind: "view" }
>["envelope"]["data"];
