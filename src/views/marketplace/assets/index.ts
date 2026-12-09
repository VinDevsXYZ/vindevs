import {
    buildPublicIdentityMap,
    getMarketplaceDiscordLoginUrl,
    publicIdentityFor,
    redactAssetListingsForPublic,
    resolveMarketplaceViewer,
    type PublicIdentity,
} from "@/services/AuthService/marketplaceAccess";
import {
    listAssetFilterValues,
    queryAssetListings,
    type AssetListingView,
} from "@/services/AssetMarketplaceService";
import {
    discountPercent,
    isNewListing,
} from "@/services/AssetMarketplaceService/listingFacts";
import {
    getAssetRecommendationShelves,
    recordAssetSearch,
} from "@/services/AssetRecommendationService";
import { emitPublicBrowse } from "@/services/FunnelService";
import { buildAbsoluteUrl } from "@/utils/html";
import type { AssetCatalog } from "@contracts/assets";
import type { ViewContext, ViewResult } from "../../_types";
import { limitPublicMarketplaceReads } from "../_publicRead";

const path = "/marketplace/assets";
const checkPublicLimit = limitPublicMarketplaceReads(180);

const CATEGORY_OPTIONS = [
    { value: "models", label: "Models" },
    { value: "scripts", label: "Scripts" },
    { value: "ui", label: "UI Kits" },
    { value: "builds", label: "Builds" },
    { value: "audio", label: "Audio" },
    { value: "other", label: "Other" },
] as const;

const TYPE_OPTIONS = [
    { value: "rbxm", label: "RBXM" },
    { value: "rbxl", label: "RBXL" },
    { value: "model", label: "3D Model" },
    { value: "pack", label: "Pack" },
] as const;

const PRICE_OPTIONS = [
    { value: "under10", label: "Under $10" },
    { value: "mid", label: "$10–$25" },
    { value: "upper", label: "$25–$75" },
    { value: "premium", label: "$75+" },
] as const;

const SORT_OPTIONS = [
    { value: "popular", label: "Popular" },
    { value: "newest", label: "New" },
    { value: "rating", label: "Top rated" },
    { value: "price_asc", label: "Price ↑" },
    { value: "price_desc", label: "Price ↓" },
] as const;

const PRICE_BOUNDS: Record<
    string,
    { minPriceUsd?: number; maxPriceUsd?: number }
> = {
    under10: { maxPriceUsd: 10 },
    mid: { minPriceUsd: 10, maxPriceUsd: 25 },
    upper: { minPriceUsd: 25, maxPriceUsd: 75 },
    premium: { minPriceUsd: 75 },
};

const filterOptions = (
    values: string[],
    preferred: readonly { value: string; label: string }[],
) => {
    const options = new Map(preferred.map((option) => [option.value, option]));
    for (const value of values.sort()) {
        const key = value.toLowerCase();
        if (!options.has(key)) options.set(key, { value: key, label: value });
    }
    return [...options.values()];
};

const normalizedCategory = (value: string) => {
    const key = value.toLowerCase();
    if (key === "3d models") return "models";
    if (key === "ui kits") return "ui";
    return key;
};

const uniqueById = (listings: AssetListingView[]) => {
    const seen = new Set<string>();
    return listings.filter((listing) => {
        if (seen.has(listing.id)) return false;
        seen.add(listing.id);
        return true;
    });
};

/** A rail is only worth shelf space when it mostly shows something new. */
const mostlyFresh = (
    listings: AssetListingView[],
    shown: Set<string>,
    minimum = 3,
) => {
    if (listings.length < minimum) return false;
    const fresh = listings.filter((listing) => !shown.has(listing.id));
    return fresh.length >= Math.ceil(listings.length * 0.35);
};

const markShown = (listings: AssetListingView[], shown: Set<string>) => {
    listings.forEach((listing) => shown.add(listing.id));
};

type CreatorAggregate = {
    id: string;
    tag: string;
    verified: boolean;
    premium: boolean;
    count: number;
    sales: number;
    portfolioUrl: string | null;
};

export type AssetStorefrontCreator = Omit<
    CreatorAggregate,
    "id" | "portfolioUrl"
> & { href: string };

type AssetShelf = {
    key: string;
    title: string;
    subtitle?: string;
    listings: AssetListingView[];
    seeAllParams?: string;
};

export const load = async (ctx: ViewContext) => {
    const session = ctx.session;
    const viewer = await resolveMarketplaceViewer(session);
    const assetsSignInRedirect = ctx.originalUrl || path;
    if (viewer.isPublic) {
        const rateLimit = checkPublicLimit(ctx);
        if (rateLimit) return rateLimit;
        emitPublicBrowse({
            ...ctx.growth,
            userId: viewer.userId,
            path: assetsSignInRedirect,
            gate: "asset_marketplace_interaction",
        });
    }

    const q = (key: string, max = 120) =>
        typeof ctx.query[key] === "string"
            ? String(ctx.query[key]).trim().slice(0, max)
            : "";
    const initial = {
        search: q("search"),
        category: q("category", 40),
        assetType: q("assetType", 40),
        tag: q("tag", 50).toLowerCase(),
        // `?sellerId=` carries a Discord snowflake. Public viewers never receive
        // one from us, so it is not echoed back into the page either.
        sellerId: viewer.isPublic ? "" : q("sellerId", 80),
        sort: SORT_OPTIONS.some((opt) => opt.value === q("sort", 20))
            ? q("sort", 20)
            : "popular",
        price: PRICE_OPTIONS.some((opt) => opt.value === q("price", 20))
            ? q("price", 20)
            : "",
        all: q("all", 4) ? "1" : "",
    };
    const paymentStatus = q("payment", 20);

    if (ctx.surface === "api" && q("catalog", 1) === "1") {
        const { search, category, assetType, tag, sellerId, sort, price } =
            initial;
        const facets = await listAssetFilterValues();
        const categoryKey = normalizedCategory(category);
        const assetTypeKey = assetType.toLowerCase();
        const result = await queryAssetListings({
            page: Math.max(1, Number.parseInt(q("page", 8), 10) || 1),
            pageSize: 24,
            search,
            category,
            assetType,
            categoryChoices: category
                ? facets.categories.filter(
                      (value) => normalizedCategory(value) === categoryKey,
                  )
                : undefined,
            assetTypeChoices: assetType
                ? facets.assetTypes.filter(
                      (value) => value.toLowerCase() === assetTypeKey,
                  )
                : undefined,
            tag,
            sellerId,
            sort: SORT_OPTIONS.find((option) => option.value === sort)?.value,
            ...PRICE_BOUNDS[price],
        });
        const listings = viewer.isPublic
            ? redactAssetListingsForPublic(
                  result.listings,
                  await buildPublicIdentityMap(
                      result.listings.map(({ seller }) => seller.id),
                  ),
              )
            : result.listings;
        if (session?.user.id && (search || category || assetType || tag)) {
            void recordAssetSearch(session.user.id, {
                query: search || null,
                category: category || null,
                assetType: assetType || null,
                tag: tag || null,
            }).catch(() => null);
        }
        return {
            kind: "view",
            envelope: {
                shell: {
                    title: "Roblox assets",
                    description:
                        "Find models, scripts, and other ready-made assets.",
                    sessionUser: ctx.sessionUser,
                },
                data: {
                    presentation: "catalog" as const,
                    initial: {
                        ...initial,
                        category: categoryKey,
                        assetType: assetTypeKey,
                    },
                    paymentStatus,
                    categories: filterOptions(
                        facets.categories.filter(
                            (value) =>
                                normalizedCategory(value) ===
                                value.toLowerCase(),
                        ),
                        CATEGORY_OPTIONS,
                    ),
                    assetTypes: filterOptions(facets.assetTypes, TYPE_OPTIONS),
                    priceRanges: PRICE_OPTIONS,
                    sortOptions: SORT_OPTIONS,
                    page: result.page,
                    total: result.total,
                    hasNext: result.hasNext,
                    hasPrevious: result.hasPrevious,
                    listings: listings.map((listing) => ({
                        id: listing.id,
                        title: listing.title,
                        summary: listing.shortDescription,
                        priceUsd: listing.priceUsd,
                        category: listing.category,
                        thumbnailUrl: listing.thumbnailUrl,
                        sellerName: listing.seller.tag,
                        rating: listing.rating,
                    })),
                } satisfies AssetCatalog,
            },
        } satisfies ViewResult<AssetCatalog>;
    }

    // ---- discovery data (single pass, in-process reads are cheap) ----
    const [rawShelves, newestResult, poolResult] = await Promise.all([
        getAssetRecommendationShelves(session?.user.id ?? null).catch(
            () => null,
        ),
        queryAssetListings({ sort: "newest", pageSize: 12 }).catch(() => null),
        queryAssetListings({ sort: "popular", pageSize: 48 }).catch(() => null),
    ]);

    const rawNewest = newestResult?.listings ?? [];
    // Seller snowflakes are kept on this copy for server-side grouping only.
    const rawPool = uniqueById([
        ...(poolResult?.listings ?? []),
        ...rawNewest,
        ...(rawShelves?.trending ?? []),
        ...(rawShelves?.featured ?? []),
        ...(rawShelves?.staffPicks ?? []),
        ...(rawShelves?.recommended ?? []),
        ...(rawShelves?.recentlyViewed ?? []),
    ]);
    const totalListings = poolResult?.total ?? rawPool.length;

    // ---- redaction choke point ------------------------------------------
    // Every rail, card, feature slab and the __AM_BOOT__ payload below read
    // from `pool` / `newest` / `shelves`, so redacting them here covers the
    // whole page. The listing cache is shared, so these are copies.
    const publicIdentities: Map<string, PublicIdentity> = viewer.isPublic
        ? await buildPublicIdentityMap(
              rawPool.map((listing) => listing.seller?.id),
          )
        : new Map<string, PublicIdentity>();
    const redact = (listings: AssetListingView[]) =>
        viewer.isPublic
            ? redactAssetListingsForPublic(listings, publicIdentities)
            : listings;
    const newest = redact(rawNewest);
    const pool = redact(rawPool);
    const shelves = rawShelves
        ? {
              ...rawShelves,
              trending: redact(rawShelves.trending ?? []),
              featured: redact(rawShelves.featured ?? []),
              staffPicks: redact(rawShelves.staffPicks ?? []),
              recommended: redact(rawShelves.recommended ?? []),
              recentlyViewed: redact(rawShelves.recentlyViewed ?? []),
          }
        : null;

    // Feature slab: staff pick beats featured beats best seller.
    const feature =
        (shelves?.staffPicks ?? [])[0] ??
        (shelves?.featured ?? [])[0] ??
        (shelves?.trending ?? [])[0] ??
        newest[0] ??
        null;

    const shown = new Set<string>();
    if (feature) shown.add(feature.id);

    const rails: AssetShelf[] = [];
    const pushRail = (options: AssetShelf & { minimum?: number }) => {
        const { minimum = 3, ...shelf } = options;
        const listings = uniqueById(shelf.listings).slice(0, 10);
        if (!mostlyFresh(listings, shown, minimum)) return;
        rails.push({ ...shelf, listings });
        markShown(listings, shown);
    };

    // Personal shelves lead when they exist: recognition beats recall.
    if (session && (shelves?.recommended ?? []).length >= 4) {
        pushRail({
            key: "for-you",
            title: "Picked for you",
            subtitle: "Based on what you view and search here.",
            listings: shelves!.recommended,
            minimum: 4,
        });
    }

    // The "popular" sort ranks by all-time purchase count, so a purchase rail
    // is only honest when the listings in it have actually been bought. There
    // is no weekly purchase window in the data, so no "this week" claims. With
    // zero purchases the slot falls back to a plain newest rail instead.
    const purchasedTrending = (shelves?.trending ?? []).filter(
        (listing) => listing.purchaseCount > 0,
    );
    if (purchasedTrending.length >= 3) {
        pushRail({
            key: "trending",
            title: "Most purchased",
            subtitle: "Ranked by completed purchases.",
            listings: purchasedTrending,
            seeAllParams: "sort=popular&all=1",
        });
    } else {
        pushRail({
            key: "new-assets",
            title: "New assets",
            subtitle: "The latest additions to the shelves.",
            listings: newest,
            seeAllParams: "sort=newest&all=1",
        });
    }

    const freshListings = newest.filter((listing) => isNewListing(listing));
    pushRail({
        key: "new",
        title: "New this week",
        subtitle: "Fresh from the review queue.",
        listings: freshListings.length >= 3 ? freshListings : newest,
        seeAllParams: "sort=newest&all=1",
    });

    const gems = pool
        .filter(
            (listing) =>
                (listing.rating.average ?? 0) >= 4.5 &&
                listing.rating.count >= 1 &&
                listing.purchaseCount <= 3,
        )
        .sort((a, b) => (b.rating.average ?? 0) - (a.rating.average ?? 0));
    pushRail({
        key: "gems",
        title: "Hidden gems",
        subtitle: "Loved by their buyers, not yet famous.",
        listings: gems,
    });

    const deals = pool
        .filter((listing) => Boolean(discountPercent(listing)))
        .sort((a, b) => (discountPercent(b) ?? 0) - (discountPercent(a) ?? 0));
    pushRail({
        key: "deals",
        title: "Price drops",
        subtitle: "Marked down by their creators.",
        listings: deals,
    });

    pushRail({
        key: "under10",
        title: "Under $10",
        subtitle: "Finished assets, delivered on checkout.",
        listings: pool.filter(
            (listing) =>
                typeof listing.priceUsd === "number" && listing.priceUsd <= 10,
        ),
        seeAllParams: "price=under10",
    });

    if (session && (shelves?.recentlyViewed ?? []).length >= 2) {
        pushRail({
            key: "recent",
            title: "Continue browsing",
            subtitle: "Assets you looked at recently.",
            listings: shelves!.recentlyViewed,
            minimum: 2,
        });
    }

    // Category shelves for whatever the inventory actually stocks.
    const byCategory = new Map<string, AssetListingView[]>();
    for (const listing of pool) {
        const key = listing.category ?? "other";
        const bucket = byCategory.get(key) ?? [];
        bucket.push(listing);
        byCategory.set(key, bucket);
    }
    const categoryShelves = CATEGORY_OPTIONS.map((option) => ({
        option,
        listings: byCategory.get(option.value) ?? [],
    }))
        .filter((entry) => entry.listings.length >= 3)
        .sort((a, b) => b.listings.length - a.listings.length)
        .slice(0, 3);
    for (const entry of categoryShelves) {
        pushRail({
            key: `cat-${entry.option.value}`,
            title: entry.option.label,
            subtitle: `${entry.listings.length}+ in this lane.`,
            listings: entry.listings,
            seeAllParams: `category=${entry.option.value}`,
        });
    }

    // Creators strip. Grouping needs the real seller id, so it runs over the
    // unredacted copy and the public display name is substituted per entry.
    const creatorsMap = new Map<string, CreatorAggregate>();
    for (const listing of rawPool) {
        const entry = creatorsMap.get(listing.seller.id) ?? {
            id: listing.seller.id,
            tag: viewer.isPublic
                ? publicIdentityFor(publicIdentities, listing.seller.id)
                      .displayName
                : listing.seller.tag,
            verified: listing.seller.verifiedBadge,
            premium: listing.seller.premiumActive,
            count: 0,
            sales: 0,
            portfolioUrl: listing.seller.portfolio?.url ?? null,
        };
        entry.count += 1;
        entry.sales += listing.purchaseCount;
        creatorsMap.set(listing.seller.id, entry);
    }
    const creators = Array.from(creatorsMap.values())
        .sort(
            (a, b) =>
                Number(b.verified) - Number(a.verified) ||
                b.sales - a.sales ||
                b.count - a.count,
        )
        .slice(0, 8)
        .map(({ id, portfolioUrl, ...creator }) => ({
            ...creator,
            href:
                portfolioUrl ||
                (viewer.isPublic
                    ? ""
                    : path + "?sellerId=" + encodeURIComponent(id)),
        }));

    // Trending tags for the search dropdown's idle state
    const tagCounts = new Map<string, number>();
    for (const listing of pool) {
        for (const tag of listing.tags) {
            const key = tag.toLowerCase();
            tagCounts.set(key, (tagCounts.get(key) ?? 0) + 1);
        }
    }
    const trendingTags = Array.from(tagCounts.entries())
        .filter(([, count]) => count >= 2)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([tag]) => tag);

    const popularCategories = CATEGORY_OPTIONS.filter(
        (option) => (byCategory.get(option.value) ?? []).length > 0,
    ).map((option) => ({ value: option.value, label: option.label }));

    // Cart snapshots for every SSR-rendered listing
    const shelfMeta: Record<
        string,
        {
            title: string;
            priceUsd: number | null;
            thumbnailUrl: string | null;
            category: string;
            assetType: string;
        }
    > = {};
    for (const listing of pool) {
        shelfMeta[listing.id] = {
            title: listing.title,
            priceUsd: listing.priceUsd,
            thumbnailUrl: listing.thumbnailUrl,
            category: listing.category ?? "Asset",
            assetType: listing.assetType ?? "Download",
        };
    }

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Marketplace Assets",
                description:
                    "Discover, buy, and sell trusted creator assets, models, scripts, UI kits, builds, and audio with protected checkout.",
                navActive: "/marketplace/assets",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: {
                    url: buildAbsoluteUrl(ctx.originalUrl),
                    badge: "Assets",
                    keywords: [
                        "creator assets",
                        "Roblox assets",
                        "models",
                        "scripts",
                        "UI kits",
                        "builds",
                        "audio assets",
                        "VinDevs assets",
                    ],
                },
            },
            data: {
                presentation: "storefront" as const,
                initial,
                paymentStatus,
                rails,
                creators,
                feature,
                listings: pool.slice(0, 12),
                totalListings,
                popularCategories,
                trendingTags,
                shelfMeta,
                categories: CATEGORY_OPTIONS,
                assetTypes: TYPE_OPTIONS,
                priceRanges: PRICE_OPTIONS,
                sortOptions: SORT_OPTIONS,
                viewer: {
                    isPublic: viewer.isPublic,
                    canInteract: viewer.canInteract,
                },
                assetsSignInRedirect,
                signInUrl: getMarketplaceDiscordLoginUrl(assetsSignInRedirect),
            },
        },
    } satisfies ViewResult<unknown>;
};
