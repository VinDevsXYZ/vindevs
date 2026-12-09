import { Prisma } from "@/utils/prisma";
import type { Prisma as PrismaNamespace } from "@/../generated/prisma";
import { container } from "@sapphire/framework";
import {
    getMarketplaceConfig,
    getAllGuilds,
    updateMarketplaceConfig,
} from "@/services/GuildService";
import { sanitizeUserText } from "@/utils/textFilter";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import { buildAssetListingPreview } from "@/services/AssetMarketplaceService/discord";
import { ChannelType, type ForumChannel, type ThreadChannel } from "discord.js";
import {
    appendVisibleGuildFieldFilters,
    isHiddenGuildId,
} from "@/services/GuildVisibilityService";
import { getDecorationConfig } from "@/services/ExperienceService";
import { isPremiumActive } from "@/services/PremiumService";
import path from "node:path";
import { getMediaStoragePath } from "@/services/StorageService/mediaPaths";
import {
    fetchPublicPortfolioReferences,
    type PublicPortfolioReference,
} from "@/services/MarketplaceReachabilityService";
import {
    STANDARD_ASSET_PLATFORM_FEE_PERCENT,
    PREMIUM_ASSET_PLATFORM_FEE_PERCENT,
} from "@/services/AssetMarketplaceService/fees";
import { getOrgWithMembership } from "@/services/OrganizationService/organizations";
import {
    resolveOrgPermissions,
    OrgPermissionError,
} from "@/services/OrganizationService/permissions";
import { requireOrgFeature } from "@/services/OrganizationService/entitlements";

const DEFAULT_PAGE_SIZE = 12;
/**
 * Hard ceiling for a single listings page. `queryAssetListings` is reachable
 * from the public JSON API, so without this an unauthenticated caller can ask
 * for one page of every approved listing (a bulk seller export). Every
 * in-process caller asks for 48 or fewer, so this clamp is invisible to them.
 */
const MAX_PAGE_SIZE = 50;
const ASSET_LISTING_REQUIRED_APPROVALS = 1;
const ASSETS_CHANNEL_FALLBACK_NAMES = new Set([
    "marketplace-assets",
    "asset-marketplace",
    "assets-for-sale",
    "assets_for_sale",
    "asset-for-sale",
    "asset-market",
    "assets",
]);
export const ASSET_FORUM_TAGS = [
    "Scripts",
    "Models",
    "Packs",
    "Effects",
    "UI",
    "Audio",
    "Other",
] as const;
type AssetForumTag = (typeof ASSET_FORUM_TAGS)[number];
const MAX_FORUM_TAGS = 20;

export const resolveAssetForumTag = (listing: {
    category?: string | null;
    assetType?: string | null;
    tags?: string[];
}): AssetForumTag => {
    const searchable = [
        listing.category,
        listing.assetType,
        ...(listing.tags ?? []),
    ]
        .filter((value): value is string => Boolean(value))
        .join(" ")
        .toLowerCase();

    if (/\b(script|scripts|code|plugin|plugins|system|systems)\b/.test(searchable)) return "Scripts";
    if (/\b(model|models|mesh|meshes|3d)\b/.test(searchable)) return "Models";
    if (/\b(pack|packs|bundle|bundles|kit|kits)\b/.test(searchable)) return "Packs";
    if (/\b(effect|effects|vfx|particle|particles|animation|animations)\b/.test(searchable)) return "Effects";
    if (/\b(ui|gui|interface|interfaces|hud|huds)\b/.test(searchable)) return "UI";
    if (/\b(audio|sound|sounds|music|sfx|voice)\b/.test(searchable)) return "Audio";
    return "Other";
};

const buildAssetForumThreadName = (title: string, tag: AssetForumTag) => {
    const safeTitle = sanitizeUserText(title || "Untitled Asset")
        .replace(/\s+/g, " ")
        .trim();
    return `[${tag}] ${safeTitle || "Untitled Asset"}`.slice(0, 100);
};

const ensureAssetForumTags = async (forum: ForumChannel) => {
    const requiredNames = new Set(
        ASSET_FORUM_TAGS.map((name) => name.toLowerCase())
    );
    const existingNames = new Set(
        forum.availableTags.map((tag) => tag.name.toLowerCase())
    );
    if (ASSET_FORUM_TAGS.every((name) => existingNames.has(name.toLowerCase()))) {
        return forum;
    }

    const retainedTags = forum.availableTags
        .filter((tag) => !requiredNames.has(tag.name.toLowerCase()))
        .slice(0, MAX_FORUM_TAGS - ASSET_FORUM_TAGS.length);
    const requiredTags = ASSET_FORUM_TAGS.map(
        (name) =>
            forum.availableTags.find(
                (tag) => tag.name.toLowerCase() === name.toLowerCase()
            ) ?? { name }
    );
    return forum.setAvailableTags(
        [...retainedTags, ...requiredTags],
        "Ensure asset marketplace forum tags"
    );
};

const resolveAssetForumTagId = (forum: ForumChannel, tag: AssetForumTag) =>
    forum.availableTags.find(
        (availableTag) => availableTag.name.toLowerCase() === tag.toLowerCase()
    )?.id ?? null;

export type AssetQueryOptions = {
    page?: number;
    pageSize?: number;
    ids?: string[];
    category?: string;
    assetType?: string;
    categoryChoices?: string[];
    assetTypeChoices?: string[];
    search?: string;
    sellerId?: string;
    sort?:
        | "newest"
        | "price_asc"
        | "price_desc"
        | "rating"
        | "popular"
        | "featured"
        | "staff_picked";
    minPriceUsd?: number | null;
    maxPriceUsd?: number | null;
    tag?: string;
    featuredOnly?: boolean;
    staffPickedOnly?: boolean;
};

export type AssetListingView = {
    id: string;
    title: string;
    description: string;
    shortDescription: string;
    status: string;
    priceUsd: number | null;
    compareAtUsd: number | null;
    category: string | null;
    assetType: string | null;
    tags: string[];
    thumbnailUrl: string | null;
    previewModelUrl: string | null;
    watermarkText: string | null;
    watermarkUrl: string | null;
    seller: {
        id: string;
        tag: string;
        verifiedBadge: boolean;
        premiumActive: boolean;
        portfolio: PublicPortfolioReference | null;
    };
    rating: {
        average: number | null;
        count: number;
    };
    purchaseCount: number;
    featured: boolean;
    staffPick: {
        month: string | null;
        pickedAt: Date | null;
    } | null;
    decoration?: {
        id: string;
        label: string;
        accent: string;
        background: string;
        preview?: string | null;
        motion?: string | null;
    } | null;
    createdAt: Date | null;
    approvedAt: Date | null;
    requiredApprovals: number;
    reviewCount: number;
};

export type AssetQueryResult = {
    listings: AssetListingView[];
    page: number;
    pageSize: number;
    total: number;
    pageCount: number;
    hasNext: boolean;
    hasPrevious: boolean;
};

export type AssetCreateInput = {
    sellerId: string;
    /** Organization that owns the listing (id or slug). null = personal. */
    orgId?: string | null;
    title: string;
    description: string;
    shortDescription?: string | null;
    priceUsd?: number | null;
    compareAtUsd?: number | null;
    sku?: string | null;
    category?: string | null;
    assetType?: string | null;
    tags?: string[];
    contributors?: string[];
    consentStatement?: string | null;
    includedItems?: string | null;
    requirements?: string | null;
    compatibility?: string | null;
    importInstructions?: string | null;
    licenseTerms?: string | null;
    version?: string | null;
    thumbnailUrl?: string | null;
    previewModelUrl?: string | null;
    watermarkText?: string | null;
    watermarkUrl?: string | null;
    listingDecoration?: string | null;
    origin?: string | null;
    sourceGuildId?: string | null;
    files: Array<{
        fileName: string;
        originalName: string;
        size: number;
        mimeType: string;
        storagePath: string;
        previewUrl?: string | null;
        fileType?: string | null;
        oversizeUnits?: number;
        oversizeFeeUsd?: number;
    }>;
    media: Array<{
        url: string;
        caption?: string | null;
    }>;
};

export type AssetUpdateInput = AssetCreateInput & {
    listingId: string;
};

const stripMarkdown = (value: string) => {
    return value
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/^#{1,6}\s+/gm, "")
        .replace(/^\s*[-*+]\s+/gm, "")
        .replace(/^\s*\d+\.\s+/gm, "")
        .replace(/!\[.*?\]\(.*?\)/g, "")
        .replace(/\[(.*?)\]\(.*?\)/g, "$1")
        .replace(/[*_~]/g, "")
        .replace(/\s+/g, " ")
        .trim();
};

const summarizeDescription = (description: string | null) => {
    if (!description) return "No description provided.";
    const cleaned = stripMarkdown(description.trim());
    if (!cleaned) return "No description provided.";
    if (cleaned.length <= 200) return cleaned;
    return `${cleaned.slice(0, 200).trim()}…`;
};

const fetchSellerDirectory = async (sellerIds: string[]) => {
    const sapphire = container.client;
    const directory = new Map<string, { username: string; discriminator?: string | null }>();

    await Promise.all(
        sellerIds.map(async (sellerId) => {
            try {
                const user =
                    sapphire.users.cache.get(sellerId) ??
                    (await sapphire.users.fetch(sellerId));
                if (user) {
                    directory.set(sellerId, {
                        username: user.username,
                        discriminator: user.discriminator,
                    });
                } else {
                    directory.set(sellerId, {
                        username: "VinDevs creator",
                        discriminator: null,
                    });
                }
            } catch {
                directory.set(sellerId, {
                    username: "VinDevs creator",
                    discriminator: null,
                });
            }
        })
    );

    return directory;
};

const formatDiscordTag = (input: {
    username: string;
    discriminator?: string | null;
    globalName?: string | null;
}) => {
    const base =
        input.discriminator && input.discriminator !== "0"
            ? `${input.username}#${input.discriminator}`
            : input.username;
    const globalName = input.globalName?.trim();
    if (globalName && globalName.length && globalName !== input.username) {
        return `${globalName} (${base})`;
    }
    return base;
};

const resolveSellerPreviewContext = async (sellerId: string) => {
    let sellerTag: string | null = null;
    let sellerAvatarUrl: string | null = null;

    try {
        const sellerUser =
            container.client.users.cache.get(sellerId) ??
            (await container.client.users.fetch(sellerId));
        if (sellerUser) {
            sellerTag = formatDiscordTag({
                username: sellerUser.username,
                discriminator: sellerUser.discriminator,
                globalName: sellerUser.globalName,
            });
            sellerAvatarUrl = sellerUser.displayAvatarURL({
                size: 256,
                extension: "png",
            });
        }
    } catch {
        // Ignore avatar/tag fetch errors for preview cards.
    }

    const ratingAggregate = await Prisma.middlemanCaseRating.aggregate({
        where: { targetId: sellerId },
        _avg: { score: true },
        _count: { _all: true },
    });
    const sellerMoonCount = ratingAggregate._count?._all ?? 0;
    const sellerMoonAverageRaw = ratingAggregate._avg?.score;
    const sellerMoonAverage =
        typeof sellerMoonAverageRaw === "number" &&
        Number.isFinite(sellerMoonAverageRaw)
            ? Number(sellerMoonAverageRaw.toFixed(2))
            : null;

    return {
        sellerTag,
        sellerAvatarUrl,
        sellerMoonAverage,
        sellerMoonCount,
    };
};

const buildWhereClause = (options: AssetQueryOptions) => {
    const where: Record<string, unknown> = {
        status: "APPROVED",
    };

    const filters: Record<string, unknown>[] = [];

    if (options.categoryChoices?.length) {
        filters.push({ category: { in: options.categoryChoices } });
    } else if (options.category) {
        filters.push({ category: options.category });
    }

    if (options.ids?.length) {
        filters.push({ id: { in: options.ids } });
    }

    if (options.assetTypeChoices?.length) {
        filters.push({ assetType: { in: options.assetTypeChoices } });
    } else if (options.assetType) {
        filters.push({ assetType: options.assetType });
    }

    if (options.sellerId) {
        filters.push({ sellerId: options.sellerId });
    }

    if (options.tag) {
        filters.push({ tags: { has: options.tag } });
    }

    if (options.featuredOnly) {
        filters.push({ featuredAt: { not: null } });
    }

    if (options.staffPickedOnly) {
        filters.push({ staffPickedAt: { not: null } });
    }

    const priceFilters: Record<string, number> = {};
    if (typeof options.minPriceUsd === "number" && Number.isFinite(options.minPriceUsd)) {
        priceFilters.gte = Math.max(0, options.minPriceUsd);
    }
    if (typeof options.maxPriceUsd === "number" && Number.isFinite(options.maxPriceUsd)) {
        priceFilters.lte = Math.max(0, options.maxPriceUsd);
    }
    if (Object.keys(priceFilters).length) {
        filters.push({ priceUsd: priceFilters });
    }

    if (options.search) {
        const normalizedSearch = options.search.trim().toLowerCase();
        filters.push({
            OR: [
                {
                    title: {
                        contains: options.search,
                        mode: "insensitive",
                    },
                },
                {
                    description: {
                        contains: options.search,
                        mode: "insensitive",
                    },
                },
                ...(normalizedSearch
                    ? [
                          {
                              tags: {
                                  has: normalizedSearch,
                              },
                          },
                      ]
                    : []),
            ],
        });
    }

    if (filters.length) {
        where.AND = filters;
    }

    return appendVisibleGuildFieldFilters(where, ["sourceGuildId"]);
};

const resolveAssetOrderBy = (
    sort: AssetQueryOptions["sort"]
): PrismaNamespace.AssetListingOrderByWithRelationInput => {
    if (sort === "price_asc") return { priceUsd: "asc" };
    if (sort === "price_desc") return { priceUsd: "desc" };
    if (sort === "popular") return { purchases: { _count: "desc" } };
    if (sort === "featured") return { featuredAt: "desc" };
    if (sort === "staff_picked") return { staffPickedAt: "desc" };
    return { approvedAt: "desc" };
};

const averageScore = (reviews: Array<{ score: number }>) => {
    if (!reviews.length) return null;
    const total = reviews.reduce((sum, review) => sum + review.score, 0);
    return Number((total / reviews.length).toFixed(1));
};

const resolveListingDecoration = (
    seller: {
        activeMarketplaceDecoration?: string | null;
        decorationInventory?: string[] | null;
        premiumAccess?: boolean | null;
        premiumExpiresAt?: Date | string | null;
    },
    listingDecorationId?: string | null
) => {
    // A listing may pin its own style; otherwise it inherits the seller's
    // active marketplace decoration. Either way the seller must own it (and
    // meet the premium gate) for it to render.
    const decorationId = listingDecorationId || seller.activeMarketplaceDecoration;
    if (!decorationId) return null;
    const decoration = getDecorationConfig(decorationId);
    if (!decoration) return null;
    const inventory = Array.isArray(seller.decorationInventory)
        ? seller.decorationInventory
        : [];
    if (!inventory.includes(decorationId)) return null;
    if (decoration.requiresPremium && !isPremiumActive(seller)) return null;
    return {
        id: decoration.id,
        label: decoration.label,
        accent: decoration.accent,
        background: decoration.background,
        preview: decoration.preview ?? null,
        motion: decoration.motion ?? "drift",
    };
};

const normalizeSignedPreview = (url?: string | null) => {
    if (!url) return null;
    if (url.startsWith("/api/media/assets/previews")) {
        return signMediaPath(url);
    }
    return url;
};

export const listAssetFilterValues = async () => {
    const where = { status: "APPROVED" as const };
    const [categories, assetTypes] = await Promise.all([
        Prisma.assetListing.findMany({
            where,
            select: { category: true },
            distinct: ["category"],
        }),
        Prisma.assetListing.findMany({
            where,
            select: { assetType: true },
            distinct: ["assetType"],
        }),
    ]);
    return {
        categories: categories.flatMap(({ category }) => category || []),
        assetTypes: assetTypes.flatMap(({ assetType }) => assetType || []),
    };
};

export const queryAssetListings = async (
    options: AssetQueryOptions
): Promise<AssetQueryResult> => {
    const page = options.page && options.page > 0 ? options.page : 1;
    const pageSize = Math.min(
        MAX_PAGE_SIZE,
        options.pageSize && options.pageSize > 0
            ? options.pageSize
            : DEFAULT_PAGE_SIZE,
    );
    const where = buildWhereClause(options);

    const [total, listings] = await Promise.all([
        Prisma.assetListing.count({ where }),
        Prisma.assetListing.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: resolveAssetOrderBy(options.sort),
            include: {
                media: {
                    orderBy: { order: "asc" },
                },
                reviews: true,
                buyerReviews: {
                    where: { status: "PUBLISHED" },
                    select: {
                        score: true,
                    },
                },
                seller: {
                    select: {
                        premiumAccess: true,
                        premiumExpiresAt: true,
                        activeMarketplaceDecoration: true,
                        decorationInventory: true,
                        assetSellerLicense: {
                            select: {
                                status: true,
                                tier: true,
                            },
                        },
                    },
                },
                _count: {
                    select: {
                        purchases: true,
                    },
                },
            },
        }),
    ]);

    const sellerIds = Array.from(new Set(listings.map((listing) => listing.sellerId)));
    const [directory, publicPortfolios] = await Promise.all([
        fetchSellerDirectory(sellerIds),
        fetchPublicPortfolioReferences(sellerIds),
    ]);

    const views = listings.map((listing) => {
        const seller = directory.get(listing.sellerId);
        const tag = seller
            ? seller.discriminator && seller.discriminator !== "0"
                ? `${seller.username}#${seller.discriminator}`
                : seller.username
            : listing.sellerId;
        const media = listing.media ?? [];
        const thumbnail =
            listing.thumbnailUrl ??
            (media.length ? media[0].url : null);
        const ratingAverage = averageScore(listing.buyerReviews ?? []);
        const premiumActive = isPremiumActive(listing.seller);
        return {
            id: listing.id,
            title: sanitizeUserText(listing.title ?? "Untitled Asset"),
            description: sanitizeUserText(listing.description ?? ""),
            shortDescription: sanitizeUserText(
                listing.shortDescription ?? summarizeDescription(listing.description)
            ),
            status: listing.status,
            priceUsd: listing.priceUsd ?? null,
            compareAtUsd: listing.compareAtUsd ?? null,
            category: listing.category ?? null,
            assetType: listing.assetType ?? null,
            tags: listing.tags ?? [],
            thumbnailUrl: normalizeSignedPreview(thumbnail),
            previewModelUrl: listing.previewModelUrl ?? null,
            watermarkText: listing.watermarkText ?? null,
            watermarkUrl: listing.watermarkUrl ?? null,
            seller: {
                id: listing.sellerId,
                tag,
                verifiedBadge: listing.seller?.assetSellerLicense?.status === "APPROVED",
                premiumActive,
                portfolio: publicPortfolios.get(listing.sellerId) ?? null,
            },
            rating: {
                average: ratingAverage,
                count: listing.buyerReviews?.length ?? 0,
            },
            purchaseCount: listing._count?.purchases ?? 0,
            featured: Boolean(listing.featuredAt),
            staffPick: listing.staffPickedAt
                ? {
                      month: listing.staffPickMonth ?? null,
                      pickedAt: listing.staffPickedAt,
                  }
                : null,
            decoration: resolveListingDecoration(
                listing.seller ?? {},
                (listing as { listingDecoration?: string | null }).listingDecoration
            ),
            createdAt: listing.createdAt,
            approvedAt: listing.approvedAt ?? null,
            requiredApprovals: listing.requiredApprovals ?? ASSET_LISTING_REQUIRED_APPROVALS,
            reviewCount: listing.reviews?.length ?? 0,
        } satisfies AssetListingView;
    });

    if (options.sort === "rating") {
        views.sort((a, b) => {
            const ratingDiff = (b.rating.average ?? 0) - (a.rating.average ?? 0);
            if (ratingDiff !== 0) return ratingDiff;
            return b.rating.count - a.rating.count;
        });
    } else if (options.sort === "popular") {
        views.sort((a, b) => b.purchaseCount - a.purchaseCount);
    }

    const pageCount = Math.max(1, Math.ceil(total / pageSize));

    return {
        listings: views,
        page,
        pageSize,
        total,
        pageCount,
        hasNext: page < pageCount,
        hasPrevious: page > 1,
    };
};

export const fetchAssetListingById = async (listingId: string) => {
    const listing = await Prisma.assetListing.findUnique({
        where: { id: listingId },
        include: {
            media: { orderBy: { order: "asc" } },
            files: true,
            reviews: true,
            seller: {
                select: {
                    discordId: true,
                    premiumAccess: true,
                    premiumExpiresAt: true,
                    premiumTier: true,
                    activeMarketplaceDecoration: true,
                    decorationInventory: true,
                    assetSellerLicense: {
                        select: {
                            status: true,
                            tier: true,
                        },
                    },
                },
            },
            buyerReviews: {
                where: { status: "PUBLISHED" },
                orderBy: { createdAt: "desc" },
            },
        },
    });
    if (!listing) return null;
    if (isHiddenGuildId(listing.sourceGuildId)) return null;
    return listing;
};

const isValidAssetStoragePath = (sellerId: string, value: string) => {
    if (!value) return false;
    if (value.startsWith("r2://assets/files/")) {
        return value.includes(`/assets/files/${sellerId}/`);
    }
    const sellerRoot = path.resolve(getMediaStoragePath("assets", "files", sellerId));
    const legacySellerRoot = path.resolve("data", "assets", "files", sellerId);
    const candidate = path.resolve(value);
    return (
        candidate.startsWith(`${sellerRoot}${path.sep}`) ||
        candidate.startsWith(`${legacySellerRoot}${path.sep}`)
    );
};

export const getAssetSellerLicense = async (sellerId: string) => {
    return Prisma.assetSellerLicense.findUnique({
        where: { sellerId },
    });
};

export { STANDARD_ASSET_PLATFORM_FEE_PERCENT, PREMIUM_ASSET_PLATFORM_FEE_PERCENT };

export const calculateAssetPlatformFee = (
    amount: number,
    sellerPremiumActive = false
) => {
    if (!Number.isFinite(amount) || amount <= 0) return 0;
    return sellerPremiumActive
        ? PREMIUM_ASSET_PLATFORM_FEE_PERCENT
        : STANDARD_ASSET_PLATFORM_FEE_PERCENT;
};

/**
 * Resolve, and authorize, the organization that will own a new listing.
 *
 * The gate lives here rather than at each entry point so an org id reaching
 * the create path from a request body can never hand a listing to an org the
 * seller cannot publish for, mirroring the marketplace post gate. The stamped
 * value is always the org's id, callers may pass a slug.
 */
const resolveListingOwnerOrgId = async (
    sellerId: string,
    requestedOrgId: string | null | undefined
): Promise<string | null> => {
    if (typeof requestedOrgId !== "string" || !requestedOrgId.length) {
        return null;
    }
    const found = await getOrgWithMembership(requestedOrgId, sellerId);
    if (!found) {
        throw new OrgPermissionError("Organization not found.", "not-found");
    }
    const permissions = resolveOrgPermissions(
        found.membership,
        found.org,
        sellerId
    );
    if (!permissions.has("marketplace.post")) {
        throw new OrgPermissionError(
            "Your role in this organization can't publish asset listings."
        );
    }
    await requireOrgFeature(found.org.id, "assets.orgOwned");
    return found.org.id;
};

export const createAssetListingFromWeb = async ({
    sellerId,
    orgId,
    title,
    description,
    shortDescription,
    priceUsd,
    compareAtUsd,
    sku,
    category,
    assetType,
    tags = [],
    contributors = [],
    consentStatement,
    includedItems,
    requirements,
    compatibility,
    importInstructions,
    licenseTerms,
    version,
    thumbnailUrl,
    previewModelUrl,
    watermarkText,
    watermarkUrl,
    listingDecoration,
    origin,
    sourceGuildId,
    files,
    media,
}: AssetCreateInput) => {
    if (isHiddenGuildId(sourceGuildId)) {
        throw new Error("Selected guild is not available for asset listings.");
    }
    const requiredApprovals = ASSET_LISTING_REQUIRED_APPROVALS;
    if (!priceUsd || priceUsd <= 0) {
        throw new Error("USD price is required for asset listings.");
    }

    const ownerOrgId = await resolveListingOwnerOrgId(sellerId, orgId);

    const cleanedFiles = files.map((file) => {
        if (!isValidAssetStoragePath(sellerId, file.storagePath)) {
            throw new Error("Invalid asset upload reference.");
        }
        return {
            fileName: file.fileName,
            originalName: file.originalName,
            size: file.size,
            mimeType: file.mimeType,
            storagePath: file.storagePath,
            previewUrl: file.previewUrl ?? null,
            fileType: file.fileType ?? null,
            oversizeUnits: file.oversizeUnits ?? 0,
            oversizeFeeUsd: file.oversizeFeeUsd ?? null,
        };
    });

    const cleanedMedia = media.map((item, index) => ({
        url: item.url,
        caption: item.caption ?? null,
        order: index,
    }));

    const listing = await Prisma.assetListing.create({
        data: {
            sellerId,
            orgId: ownerOrgId,
            title,
            description,
            shortDescription: shortDescription ?? summarizeDescription(description),
            status: "PENDING_REVIEW",
            priceUsd: priceUsd ?? null,
            compareAtUsd: compareAtUsd ?? null,
            sku: sku ?? null,
            category: category ?? null,
            assetType: assetType ?? null,
            tags,
            contributors,
            consentStatement: consentStatement ?? null,
            includedItems: includedItems ?? null,
            requirements: requirements ?? null,
            compatibility: compatibility ?? null,
            importInstructions: importInstructions ?? null,
            licenseTerms: licenseTerms ?? null,
            version: version ?? null,
            thumbnailUrl: thumbnailUrl ?? null,
            previewModelUrl: previewModelUrl ?? null,
            watermarkText: watermarkText ?? null,
            watermarkUrl: watermarkUrl ?? null,
            listingDecoration: listingDecoration ?? null,
            origin: origin ?? "Website",
            sourceGuildId: sourceGuildId ?? null,
            requiredApprovals,
            files: {
                create: cleanedFiles,
            },
            media: {
                create: cleanedMedia,
            },
        },
        include: {
            media: true,
            files: true,
        },
    });

    return listing;
};

export type SellerPersonalListing = {
    id: string;
    title: string;
    status: string;
    priceUsd: number | null;
    thumbnailUrl: string | null;
    createdAt: Date;
};

/** A seller's own listings that no organization owns yet. */
export const listSellerPersonalListings = async (
    sellerId: string
): Promise<SellerPersonalListing[]> => {
    const listings = await Prisma.assetListing.findMany({
        where: { sellerId },
        orderBy: { createdAt: "desc" },
        take: 50,
    });
    return listings
        .filter(
            (listing) =>
                !listing.orgId && !isHiddenGuildId(listing.sourceGuildId)
        )
        .map((listing) => ({
            id: listing.id,
            title: listing.title,
            status: listing.status,
            priceUsd: listing.priceUsd ?? null,
            thumbnailUrl: listing.thumbnailUrl ?? null,
            createdAt: listing.createdAt,
        }));
};

/**
 * Hand one of the seller's own listings to an organization, gated exactly like
 * creating one there. Only personal listings move: re-homing a listing that an
 * org already owns would move its revenue to a different owner, so that is an
 * error rather than a silent overwrite.
 */
export const attachAssetListingToOrg = async ({
    listingId,
    sellerId,
    orgId,
}: {
    listingId: string;
    sellerId: string;
    orgId: string;
}) => {
    const ownerOrgId = await resolveListingOwnerOrgId(sellerId, orgId);
    if (!ownerOrgId) {
        throw new Error("An organization is required.");
    }
    const listing = await Prisma.assetListing.findUnique({
        where: { id: listingId },
    });
    if (!listing || listing.sellerId !== sellerId) {
        throw new Error("Asset listing not found.");
    }
    if (listing.orgId) {
        if (listing.orgId !== ownerOrgId) {
            throw new Error("Another organization already owns this asset.");
        }
        return listing;
    }
    return Prisma.assetListing.update({
        where: { id: listingId },
        data: { orgId: ownerOrgId },
    });
};

export const unpublishAssetListingNetwork = async (listingId: string) => {
    const deliveries = await Prisma.assetDelivery.findMany({
        where: { listingId },
    });
    let removedCount = 0;

    if (container.client.isReady()) {
        for (const delivery of deliveries) {
            try {
                const channel =
                    container.client.channels.cache.get(delivery.channelId) ??
                    (await container.client.channels.fetch(delivery.channelId));
                if (channel?.isThread()) {
                    await channel.delete("Asset listing edited and returned to review");
                    removedCount += 1;
                } else if (channel?.isTextBased()) {
                    const message = await channel.messages
                        .fetch(delivery.messageId)
                        .catch(() => null);
                    if (message) {
                        await message.delete().catch(() => null);
                        removedCount += 1;
                    }
                }
            } catch (error) {
                console.warn(
                    `Failed to unpublish asset delivery ${delivery.messageId}:`,
                    error
                );
            }
        }
    }

    await Prisma.assetDelivery.deleteMany({ where: { listingId } });
    return removedCount;
};

export const updateAssetListingFromWeb = async ({
    listingId,
    sellerId,
    title,
    description,
    shortDescription,
    priceUsd,
    compareAtUsd,
    sku,
    category,
    assetType,
    tags = [],
    contributors = [],
    consentStatement,
    includedItems,
    requirements,
    compatibility,
    importInstructions,
    licenseTerms,
    version,
    thumbnailUrl,
    previewModelUrl,
    watermarkText,
    watermarkUrl,
    listingDecoration,
    origin,
    sourceGuildId,
    files,
    media,
}: AssetUpdateInput) => {
    const existing = await Prisma.assetListing.findFirst({
        where: { id: listingId, sellerId },
        select: { id: true, status: true },
    });
    if (!existing) {
        throw new Error("Asset listing not found.");
    }
    if (existing.status === "SUSPENDED") {
        throw new Error("Suspended asset listings cannot be edited.");
    }
    if (isHiddenGuildId(sourceGuildId)) {
        throw new Error("Selected guild is not available for asset listings.");
    }
    if (!priceUsd || priceUsd <= 0) {
        throw new Error("USD price is required for asset listings.");
    }

    const cleanedFiles = files.map((file) => {
        if (!isValidAssetStoragePath(sellerId, file.storagePath)) {
            throw new Error("Invalid asset upload reference.");
        }
        return {
            fileName: file.fileName,
            originalName: file.originalName,
            size: file.size,
            mimeType: file.mimeType,
            storagePath: file.storagePath,
            previewUrl: file.previewUrl ?? null,
            fileType: file.fileType ?? null,
            oversizeUnits: file.oversizeUnits ?? 0,
            oversizeFeeUsd: file.oversizeFeeUsd ?? null,
        };
    });
    const cleanedMedia = media.map((item, index) => ({
        url: item.url,
        caption: item.caption ?? null,
        order: index,
    }));

    const listing = await Prisma.assetListing.update({
        where: { id: listingId },
        data: {
            title,
            description,
            shortDescription: shortDescription ?? summarizeDescription(description),
            status: "PENDING_REVIEW",
            priceUsd: priceUsd ?? null,
            compareAtUsd: compareAtUsd ?? null,
            sku: sku ?? null,
            category: category ?? null,
            assetType: assetType ?? null,
            tags,
            contributors,
            consentStatement: consentStatement ?? null,
            includedItems: includedItems ?? null,
            requirements: requirements ?? null,
            compatibility: compatibility ?? null,
            importInstructions: importInstructions ?? null,
            licenseTerms: licenseTerms ?? null,
            version: version ?? null,
            thumbnailUrl: thumbnailUrl ?? null,
            previewModelUrl: previewModelUrl ?? null,
            watermarkText: watermarkText ?? null,
            watermarkUrl: watermarkUrl ?? null,
            listingDecoration: listingDecoration ?? null,
            origin: origin ?? "Website",
            sourceGuildId: sourceGuildId ?? null,
            requiredApprovals: ASSET_LISTING_REQUIRED_APPROVALS,
            approvedAt: null,
            rejectedAt: null,
            rejectionReason: null,
            reviews: { deleteMany: {} },
            files: { deleteMany: {}, create: cleanedFiles },
            media: { deleteMany: {}, create: cleanedMedia },
        },
        include: { media: true, files: true },
    });

    await unpublishAssetListingNetwork(listingId);
    return listing;
};

export const resolveAssetsChannelId = async (guildId: string) => {
    const config = await getMarketplaceConfig(guildId);
    return config.assetsChannelId ?? null;
};

export const fetchAssetsChannel = async (
    guildId: string
): Promise<ForumChannel | null> => {
    try {
        const sapphire = container.client;
        let channelId = await resolveAssetsChannelId(guildId);

        if (channelId) {
            const configured =
                sapphire.channels.cache.get(channelId) ??
                (await sapphire.channels.fetch(channelId).catch(() => null));
            if (configured?.type === ChannelType.GuildForum) {
                return ensureAssetForumTags(configured as ForumChannel);
            }
        }

        const guild =
            sapphire.guilds.cache.get(guildId) ??
            (await sapphire.guilds.fetch(guildId).catch(() => null));
        if (!guild) return null;

        const channels = await guild.channels.fetch().catch(() => null);
        let forum = Array.from(channels?.values() ?? []).find((entry) => {
            if (!entry || entry.type !== ChannelType.GuildForum) return false;
            const normalizedName = entry.name.toLowerCase().replace(/\s+/g, "-");
            return ASSETS_CHANNEL_FALLBACK_NAMES.has(normalizedName);
        }) as ForumChannel | undefined;

        if (!forum) {
            forum = (await guild.channels.create({
                name: "marketplace-assets",
                type: ChannelType.GuildForum,
                topic: "Browse and purchase verified assets from the marketplace.",
                availableTags: ASSET_FORUM_TAGS.map((name) => ({ name })),
                reason: "Create the synchronized asset marketplace forum",
            })) as ForumChannel;
        }

        if (channelId !== forum.id) {
            await updateMarketplaceConfig(guildId, { assetsChannelId: forum.id });
        }
        return ensureAssetForumTags(forum);
    } catch (error) {
        console.error("Failed to resolve asset marketplace forum:", error);
        return null;
    }
};

// Forum cards must always show the seller-provided artwork. When the listing
// row itself has no thumbnailUrl, fall back to the first uploaded media entry
// instead of letting the card render without a preview.
const resolveListingThumbnailUrl = async (listing: {
    id: string;
    thumbnailUrl?: string | null;
}): Promise<string | null> => {
    const direct = listing.thumbnailUrl?.trim();
    if (direct) return direct;
    const media = await Prisma.assetMedia
        .findFirst({
            where: { listingId: listing.id },
            orderBy: { order: "asc" },
            select: { url: true },
        })
        .catch(() => null);
    return media?.url?.trim() || null;
};

export const publishAssetListingNetwork = async (listingId: string) => {
    const listing = await Prisma.assetListing.findUnique({
        where: { id: listingId },
        include: {
            seller: {
                select: {
                    premiumAccess: true,
                    premiumExpiresAt: true,
                    activeMarketplaceDecoration: true,
                    decorationInventory: true,
                },
            },
        },
    });
    if (!listing) return [];

    const [guilds, existingDeliveries] = await Promise.all([
        getAllGuilds(),
        Prisma.assetDelivery.findMany({
            where: { listingId },
        }),
    ]);
    const sellerPreview = await resolveSellerPreviewContext(listing.sellerId);
    const thumbnailUrl = await resolveListingThumbnailUrl(listing);

    const priorDeliveries = new Set(existingDeliveries.map((row) => row.guildId));
    const results: Array<{ guildId: string; channelId: string; messageId: string; url: string }> = [];

    for (const guild of guilds) {
        if (!guild.id || priorDeliveries.has(guild.id)) continue;
        try {
            const forum = await fetchAssetsChannel(guild.id);
            if (!forum) continue;

            const components = buildAssetListingPreview({
                id: listing.id,
                title: listing.title,
                description: listing.shortDescription ?? listing.description,
                priceUsd: listing.priceUsd,
                category: listing.category,
                assetType: listing.assetType,
                sellerId: listing.sellerId,
                sellerTag: sellerPreview.sellerTag,
                sellerAvatarUrl: sellerPreview.sellerAvatarUrl,
                sellerMoonAverage: sellerPreview.sellerMoonAverage,
                sellerMoonCount: sellerPreview.sellerMoonCount,
                thumbnailUrl,
                sourceLabel: listing.origin ?? null,
                decoration: resolveListingDecoration(
                    listing.seller,
                    (listing as { listingDecoration?: string | null }).listingDecoration
                ),
            });

            const forumTag = resolveAssetForumTag(listing);
            const forumTagId = resolveAssetForumTagId(forum, forumTag);
            const thread = await forum.threads.create({
                name: buildAssetForumThreadName(listing.title, forumTag),
                appliedTags: forumTagId ? [forumTagId] : [],
                reason: `Publish marketplace asset ${listing.id}`,
                message: {
                    components,
                    flags: "IsComponentsV2",
                },
            });
            const message = await thread.fetchStarterMessage();
            if (!message) {
                await thread.delete("Asset marketplace starter message was not created");
                throw new Error("Discord did not return a forum starter message.");
            }

            await Prisma.assetDelivery.create({
                data: {
                    listingId,
                    guildId: guild.id,
                    channelId: thread.id,
                    messageId: message.id,
                },
            });

            results.push({
                guildId: guild.id,
                channelId: thread.id,
                messageId: message.id,
                url: message.url,
            });
        } catch (error) {
            console.error(
                `Failed to publish asset listing ${listingId} to guild ${guild.id}:`,
                error
            );
        }
    }

    return results;
};

export const refreshAssetListingNetwork = async () => {
    const approvedListings = await Prisma.assetListing.findMany({
        where: {
            status: "APPROVED",
        },
        select: {
            id: true,
            title: true,
            shortDescription: true,
            description: true,
            priceUsd: true,
            category: true,
            assetType: true,
            tags: true,
            sellerId: true,
            thumbnailUrl: true,
            origin: true,
            listingDecoration: true,
            seller: {
                select: {
                    premiumAccess: true,
                    premiumExpiresAt: true,
                    activeMarketplaceDecoration: true,
                    decorationInventory: true,
                },
            },
        },
    });

    let refreshedListings = 0;
    let editedMessages = 0;
    let removedDeliveries = 0;
    let createdDeliveries = 0;
    let failedListings = 0;
    const sellerPreviewCache = new Map<
        string,
        Awaited<ReturnType<typeof resolveSellerPreviewContext>>
    >();

    for (const listing of approvedListings) {
        try {
            let sellerPreview = sellerPreviewCache.get(listing.sellerId);
            if (!sellerPreview) {
                sellerPreview = await resolveSellerPreviewContext(listing.sellerId);
                sellerPreviewCache.set(listing.sellerId, sellerPreview);
            }
            const thumbnailUrl = await resolveListingThumbnailUrl(listing);
            const deliveries = await Prisma.assetDelivery.findMany({
                where: { listingId: listing.id },
            });

            for (const delivery of deliveries) {
                try {
                    const channel =
                        container.client.channels.cache.get(delivery.channelId) ??
                        (await container.client.channels.fetch(delivery.channelId));
                    if (
                        !channel ||
                        !channel.isThread() ||
                        channel.parent?.type !== ChannelType.GuildForum
                    ) {
                        if (channel?.isTextBased() && !channel.isThread()) {
                            const legacyMessage = await channel.messages
                                .fetch(delivery.messageId)
                                .catch(() => null);
                            await legacyMessage?.delete().catch(() => null);
                        }
                        await Prisma.assetDelivery.delete({
                            where: { id: delivery.id },
                        });
                        removedDeliveries += 1;
                        continue;
                    }

                    const thread = channel as ThreadChannel;
                    const message = await thread.fetchStarterMessage().catch(() => null);
                    if (!message) {
                        await thread.delete("Remove stale asset marketplace thread").catch(() => null);
                        await Prisma.assetDelivery.delete({
                            where: { id: delivery.id },
                        });
                        removedDeliveries += 1;
                        continue;
                    }

                    const components = buildAssetListingPreview({
                        id: listing.id,
                        title: listing.title,
                        description: listing.shortDescription ?? listing.description,
                        priceUsd: listing.priceUsd,
                        category: listing.category,
                        assetType: listing.assetType,
                        sellerId: listing.sellerId,
                        sellerTag: sellerPreview.sellerTag,
                        sellerAvatarUrl: sellerPreview.sellerAvatarUrl,
                        sellerMoonAverage: sellerPreview.sellerMoonAverage,
                        sellerMoonCount: sellerPreview.sellerMoonCount,
                        thumbnailUrl,
                        sourceLabel: listing.origin ?? null,
                        decoration: resolveListingDecoration(
                            (listing as { seller?: any }).seller ?? {},
                            (listing as { listingDecoration?: string | null })
                                .listingDecoration
                        ),
                    });
                    const forum = await ensureAssetForumTags(
                        thread.parent as ForumChannel
                    );
                    const forumTag = resolveAssetForumTag(listing);
                    const forumTagId = resolveAssetForumTagId(forum, forumTag);
                    const expectedThreadName = buildAssetForumThreadName(
                        listing.title,
                        forumTag
                    );
                    if (thread.name !== expectedThreadName) {
                        await thread
                            .setName(expectedThreadName, "Synchronize asset title")
                            .catch(() => null);
                    }
                    if (
                        forumTagId &&
                        (thread.appliedTags.length !== 1 ||
                            thread.appliedTags[0] !== forumTagId)
                    ) {
                        await thread
                            .setAppliedTags([forumTagId], "Synchronize asset category")
                            .catch(() => null);
                    }
                    await message
                        .edit({
                            components,
                        })
                        .catch(() => null);
                    editedMessages += 1;
                } catch {
                    await Prisma.assetDelivery
                        .delete({
                            where: { id: delivery.id },
                        })
                        .catch(() => null);
                    removedDeliveries += 1;
                }
            }

            const results = await publishAssetListingNetwork(listing.id);
            createdDeliveries += results.length;
            refreshedListings += 1;
        } catch (error) {
            failedListings += 1;
            console.error(
                `Failed to refresh asset listing deliveries for ${listing.id}:`,
                error
            );
        }
    }

    return {
        scanned: approvedListings.length,
        refreshedListings,
        editedMessages,
        removedDeliveries,
        createdDeliveries,
        failedListings,
    };
};

export const reviewAssetListing = async ({
    listingId,
    reviewerId,
    decision,
    notes,
}: {
    listingId: string;
    reviewerId: string;
    decision: "APPROVED" | "REJECTED" | "REQUIRES_CHANGES";
    notes?: string | null;
}) => {
    const listing = await Prisma.assetListing.findUnique({
        where: { id: listingId },
        include: { reviews: true },
    });
    if (!listing) {
        throw new Error("Asset listing not found.");
    }
    if (isHiddenGuildId(listing.sourceGuildId)) {
        throw new Error("Asset listing not found.");
    }
    const review = await Prisma.assetListingReview.upsert({
        where: {
            listingId_reviewerId: {
                listingId,
                reviewerId,
            },
        },
        update: { decision, notes: notes ?? null },
        create: {
            listingId,
            reviewerId,
            decision,
            notes: notes ?? null,
        },
    });

    const reviews = await Prisma.assetListingReview.findMany({
        where: { listingId },
    });
    const approvals = reviews.filter((item) => item.decision === "APPROVED").length;
    const rejections = reviews.filter((item) => item.decision === "REJECTED").length;
    const needsChanges = reviews.some(
        (item) => item.decision === "REQUIRES_CHANGES"
    );

    let statusUpdate: typeof listing.status | null = null;
    if (decision === "REJECTED" || rejections > 0) {
        statusUpdate = "REJECTED";
    } else if (decision === "REQUIRES_CHANGES" || needsChanges) {
        statusUpdate = "REQUIRES_CHANGES";
    } else if (decision === "APPROVED") {
        if (approvals >= ASSET_LISTING_REQUIRED_APPROVALS) {
            statusUpdate = "APPROVED";
        }
    }

    await Prisma.assetListing.update({
        where: { id: listingId },
        data: {
            requiredApprovals: ASSET_LISTING_REQUIRED_APPROVALS,
            status: statusUpdate ?? listing.status,
            approvedAt: statusUpdate === "APPROVED" ? new Date() : listing.approvedAt,
            rejectedAt:
                statusUpdate === "REJECTED" || statusUpdate === "REQUIRES_CHANGES"
                    ? new Date()
                    : listing.rejectedAt,
            rejectionReason:
                statusUpdate === "REJECTED" || statusUpdate === "REQUIRES_CHANGES"
                    ? notes ?? null
                    : listing.rejectionReason,
        },
    });

    if (statusUpdate === "APPROVED") {
        await publishAssetListingNetwork(listingId);
    }

    return { review, status: statusUpdate ?? listing.status };
};

export const submitSellerLicenseApplication = async ({
    sellerId,
    skillRole,
    portfolioUrl,
    assetTypes,
    collaborators,
    watermarkText,
    watermarkUrl,
    applicationData,
}: {
    sellerId: string;
    skillRole?: string | null;
    portfolioUrl?: string | null;
    assetTypes?: string[];
    collaborators?: string[];
    watermarkText?: string | null;
    watermarkUrl?: string | null;
    applicationData?: PrismaNamespace.JsonValue | null;
}) => {
    return Prisma.assetSellerLicense.upsert({
        where: { sellerId },
        update: {
            status: "PENDING",
            skillRole: skillRole ?? null,
            portfolioUrl: portfolioUrl ?? null,
            assetTypes: assetTypes ?? [],
            collaborators: collaborators ?? [],
            watermarkText: watermarkText ?? null,
            watermarkUrl: watermarkUrl ?? null,
            applicationData: applicationData ?? undefined,
            reviewerId: null,
            reviewerNotes: null,
            reviewedAt: null,
        },
        create: {
            sellerId,
            status: "PENDING",
            tier: "BASE",
            skillRole: skillRole ?? null,
            portfolioUrl: portfolioUrl ?? null,
            assetTypes: assetTypes ?? [],
            collaborators: collaborators ?? [],
            watermarkText: watermarkText ?? null,
            watermarkUrl: watermarkUrl ?? null,
            applicationData: applicationData ?? undefined,
        },
    });
};

export const reviewSellerLicense = async ({
    sellerId,
    reviewerId,
    status,
    tier,
    notes,
}: {
    sellerId: string;
    reviewerId: string;
    status: "APPROVED" | "REJECTED" | "REVOKED";
    tier?: "BASE" | "SENIOR";
    notes?: string | null;
}) => {
    return Prisma.assetSellerLicense.update({
        where: { sellerId },
        data: {
            status,
            tier: tier ?? undefined,
            reviewerId,
            reviewerNotes: notes ?? null,
            reviewedAt: new Date(),
        },
    });
};

export const createAssetPurchase = async ({
    buyerId,
    listingId,
}: {
    buyerId: string;
    listingId: string;
}) => {
    const listing = await Prisma.assetListing.findUnique({
        where: { id: listingId },
        include: {
            seller: {
                select: {
                    premiumAccess: true,
                    premiumExpiresAt: true,
                },
            },
        },
    });
    if (!listing || listing.status !== "APPROVED") {
        throw new Error("Asset listing is not available.");
    }
    if (listing.sellerId === buyerId) {
        throw new Error("You cannot purchase your own asset.");
    }
    if (!listing.priceUsd) {
        throw new Error("This asset is not available for checkout yet.");
    }

    const amountUsd = listing.priceUsd;
    const feePercent = calculateAssetPlatformFee(
        amountUsd,
        isPremiumActive(listing.seller)
    );
    const feeUsd = Math.max(0, Number(((amountUsd * feePercent) / 100).toFixed(2)));
    const holdUntil = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    return Prisma.assetPurchase.create({
        data: {
            listingId: listing.id,
            buyerId,
            sellerId: listing.sellerId,
            status: "HELD",
            amountUsd,
            platformFeePercent: feePercent,
            platformFeeUsd: feeUsd,
            holdUntil,
        },
    });
};

export const releaseAssetPurchase = async ({
    purchaseId,
    releaseToSeller = true,
}: {
    purchaseId: string;
    releaseToSeller?: boolean;
}) => {
    const purchase = await Prisma.assetPurchase.findUnique({
        where: { id: purchaseId },
    });
    if (!purchase) {
        throw new Error("Purchase not found.");
    }
    if (purchase.status === "RELEASED" || purchase.status === "REFUNDED") {
        return purchase;
    }

    const amountUsd = purchase.amountUsd ?? 0;
    const feeUsd = purchase.platformFeeUsd ?? 0;
    const payoutUsd = Math.max(0, amountUsd - feeUsd);

    return Prisma.$transaction(async (tx) => {
        if (releaseToSeller) {
            await tx.userProfile.update({
                where: { discordId: purchase.sellerId },
                data: {
                    assetBalanceUsd: {
                        increment: payoutUsd,
                    },
                },
            });
        }

        return tx.assetPurchase.update({
            where: { id: purchaseId },
            data: {
                status: releaseToSeller ? "RELEASED" : "REFUNDED",
                payoutReleasedAt: new Date(),
            },
        });
    });
};

export const releaseMaturedAssetPayouts = async () => {
    const now = new Date();
    const purchases = await Prisma.assetPurchase.findMany({
        where: {
            status: "HELD",
            holdUntil: { lte: now },
        },
        select: { id: true },
    });

    let released = 0;
    for (const purchase of purchases) {
        try {
            await releaseAssetPurchase({
                purchaseId: purchase.id,
                releaseToSeller: true,
            });
            released += 1;
        } catch (error) {
            console.error("Failed to release asset payout:", error);
        }
    }

    return released;
};

export const listPendingAssetListings = async (limit = 25) => {
    return Prisma.assetListing.findMany({
        where: appendVisibleGuildFieldFilters(
            {
                status: "PENDING_REVIEW",
            },
            ["sourceGuildId"]
        ) as any,
        orderBy: { createdAt: "asc" },
        take: limit,
        include: {
            media: { orderBy: { order: "asc" } },
            files: true,
            reviews: true,
            seller: true,
        },
    });
};

export const listSellerLicenseApplications = async (limit = 25) => {
    return Prisma.assetSellerLicense.findMany({
        where: { status: "PENDING" },
        orderBy: { createdAt: "asc" },
        take: limit,
        include: { seller: true },
    });
};
