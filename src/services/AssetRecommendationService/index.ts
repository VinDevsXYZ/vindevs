import { container } from "@sapphire/framework";
import { ContainerBuilder, TextDisplayBuilder } from "discord.js";
import { Prisma } from "@/utils/prisma";
import { getAllGuilds } from "@/services/GuildService";
import {
    queryAssetListings,
    type AssetListingView,
} from "@/services/AssetMarketplaceService";
import { buildAssetListingPreview } from "@/services/AssetMarketplaceService/discord";

const VIEW_DEDUPE_MS = 6 * 60 * 60 * 1000;
const SEARCH_DEDUPE_MS = 30 * 60 * 1000;
const HISTORY_LIMIT = 40;
const SHELF_LIMIT = 8;

const canSendMessage = (
    channel: unknown
): channel is { send: (payload: unknown) => Promise<unknown> } =>
    Boolean(
        channel &&
            typeof channel === "object" &&
            typeof (channel as { send?: unknown }).send === "function"
    );

const isTextBasedChannel = (channel: unknown) =>
    Boolean(
        channel &&
            typeof channel === "object" &&
            typeof (channel as { isTextBased?: unknown }).isTextBased ===
                "function" &&
            (channel as { isTextBased: () => boolean }).isTextBased()
    );

const normalizeText = (value?: string | null, max = 120) => {
    const normalized = value?.trim().replace(/\s+/g, " ").slice(0, max);
    return normalized || null;
};

const currentMonthKey = (now = new Date()) => now.toISOString().slice(0, 7);

const uniqueById = (listings: AssetListingView[]) => {
    const seen = new Set<string>();
    return listings.filter((listing) => {
        if (seen.has(listing.id)) return false;
        seen.add(listing.id);
        return true;
    });
};

export const recordAssetView = async (userId: string, listingId: string) => {
    const since = new Date(Date.now() - VIEW_DEDUPE_MS);
    const [listing, duplicate] = await Promise.all([
        Prisma.assetListing.findFirst({
            where: { id: listingId, status: "APPROVED" },
            select: { id: true, category: true, assetType: true, tags: true },
        }),
        Prisma.assetDiscoveryEvent.findFirst({
            where: {
                userId,
                listingId,
                type: "VIEW",
                createdAt: { gte: since },
            },
            select: { id: true },
        }),
    ]);
    if (!listing || duplicate) return false;

    await Prisma.assetDiscoveryEvent.create({
        data: {
            userId,
            listingId,
            type: "VIEW",
            category: listing.category,
            assetType: listing.assetType,
            tags: listing.tags,
        },
    });
    return true;
};

export const recordAssetSearch = async (
    userId: string,
    input: {
        query?: string | null;
        category?: string | null;
        assetType?: string | null;
        tag?: string | null;
    }
) => {
    const query = normalizeText(input.query);
    const category = normalizeText(input.category, 50);
    const assetType = normalizeText(input.assetType, 50);
    const tag = normalizeText(input.tag, 50)?.toLowerCase() ?? null;
    if (!query && !category && !assetType && !tag) return false;

    const duplicate = await Prisma.assetDiscoveryEvent.findFirst({
        where: {
            userId,
            type: "SEARCH",
            query,
            category,
            assetType,
            createdAt: { gte: new Date(Date.now() - SEARCH_DEDUPE_MS) },
        },
        select: { id: true },
    });
    if (duplicate) return false;

    await Prisma.assetDiscoveryEvent.create({
        data: {
            userId,
            type: "SEARCH",
            query,
            category,
            assetType,
            tags: tag ? [tag] : [],
        },
    });
    return true;
};

const buildPersonalizedListings = async (
    events: Array<{
        query: string | null;
        category: string | null;
        assetType: string | null;
        tags: string[];
    }>,
    recentViews: AssetListingView[],
    trending: AssetListingView[]
) => {
    const queries = Array.from(
        new Set(events.map((event) => event.query).filter((value): value is string => Boolean(value)))
    ).slice(0, 2);
    const categories = Array.from(
        new Set(
            [
                ...events.map((event) => event.category),
                ...recentViews.map((listing) => listing.category),
            ].filter((value): value is string => Boolean(value))
        )
    ).slice(0, 2);
    const assetTypes = Array.from(
        new Set(
            [
                ...events.map((event) => event.assetType),
                ...recentViews.map((listing) => listing.assetType),
            ].filter((value): value is string => Boolean(value))
        )
    ).slice(0, 2);
    const tags = new Set(
        [...events.flatMap((event) => event.tags), ...recentViews.flatMap((listing) => listing.tags)]
            .map((tag) => tag.toLowerCase())
            .filter(Boolean)
    );

    const resultSets = await Promise.all([
        ...queries.map((search) =>
            queryAssetListings({ search, pageSize: 12, sort: "popular" }).catch(() => null)
        ),
        ...categories.map((category) =>
            queryAssetListings({ category, pageSize: 12, sort: "popular" }).catch(() => null)
        ),
        ...assetTypes.map((assetType) =>
            queryAssetListings({ assetType, pageSize: 12, sort: "popular" }).catch(() => null)
        ),
    ]);
    const viewedIds = new Set(recentViews.map((listing) => listing.id));
    const searchWords = queries.flatMap((query) => query.toLowerCase().split(/\s+/).filter(Boolean));
    const candidates = uniqueById([
        ...resultSets.flatMap((result) => result?.listings ?? []),
        ...trending,
    ]).filter((listing) => !viewedIds.has(listing.id));

    return candidates
        .map((listing) => {
            const searchable = [
                listing.title,
                listing.shortDescription,
                listing.category,
                listing.assetType,
                ...listing.tags,
            ]
                .filter(Boolean)
                .join(" ")
                .toLowerCase();
            let score = Math.min(12, listing.purchaseCount * 2);
            if (listing.category && categories.includes(listing.category)) score += 10;
            if (listing.assetType && assetTypes.includes(listing.assetType)) score += 8;
            score += listing.tags.filter((tag) => tags.has(tag.toLowerCase())).length * 5;
            score += searchWords.filter((word) => searchable.includes(word)).length * 4;
            if (listing.featured) score += 2;
            if (listing.staffPick) score += 3;
            return { listing, score };
        })
        .sort((left, right) => right.score - left.score)
        .slice(0, SHELF_LIMIT)
        .map(({ listing }) => listing);
};

export const getAssetRecommendationShelves = async (userId?: string | null) => {
    const [trendingResult, featuredResult, staffPicksResult, events] = await Promise.all([
        queryAssetListings({ sort: "popular", pageSize: SHELF_LIMIT }),
        queryAssetListings({
            featuredOnly: true,
            sort: "featured",
            pageSize: SHELF_LIMIT,
        }),
        queryAssetListings({
            staffPickedOnly: true,
            sort: "staff_picked",
            pageSize: SHELF_LIMIT,
        }),
        userId
            ? Prisma.assetDiscoveryEvent.findMany({
                  where: { userId },
                  orderBy: { createdAt: "desc" },
                  take: HISTORY_LIMIT,
                  select: {
                      listingId: true,
                      type: true,
                      query: true,
                      category: true,
                      assetType: true,
                      tags: true,
                      createdAt: true,
                  },
              })
            : Promise.resolve([]),
    ]);

    const recentViewIds = Array.from(
        new Set(
            events
                .filter((event) => event.type === "VIEW")
                .map((event) => event.listingId)
                .filter((value): value is string => Boolean(value))
        )
    ).slice(0, SHELF_LIMIT);
    const recentViewResult = recentViewIds.length
        ? await queryAssetListings({ ids: recentViewIds, pageSize: recentViewIds.length })
        : null;
    const recentViewById = new Map(
        (recentViewResult?.listings ?? []).map((listing) => [listing.id, listing])
    );
    const recentlyViewed = recentViewIds
        .map((id) => recentViewById.get(id))
        .filter((listing): listing is AssetListingView => Boolean(listing));
    const searchEvents = events.filter((event) => event.type === "SEARCH");
    const recommended = userId
        ? await buildPersonalizedListings(
              searchEvents,
              recentlyViewed,
              trendingResult.listings
          )
        : trendingResult.listings;
    const seenSearches = new Set<string>();
    const searchHistory = searchEvents
        .map((event) => {
            const key = [event.query, event.category, event.assetType, ...event.tags]
                .filter(Boolean)
                .join("|");
            if (!key || seenSearches.has(key)) return null;
            seenSearches.add(key);
            const params = new URLSearchParams();
            if (event.query) params.set("search", event.query);
            if (event.category) params.set("category", event.category);
            if (event.assetType) params.set("assetType", event.assetType);
            if (event.tags[0]) params.set("tag", event.tags[0]);
            return {
                label:
                    event.query ||
                    event.category ||
                    event.assetType ||
                    event.tags[0] ||
                    "Asset search",
                href: `/marketplace/assets?${params.toString()}`,
                createdAt: event.createdAt,
            };
        })
        .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
        .slice(0, 10);

    return {
        recommended,
        recentlyViewed,
        trending: trendingResult.listings,
        featured: featuredResult.listings,
        staffPicks: staffPicksResult.listings,
        searchHistory,
    };
};

export const setAssetFeatured = async (
    listingId: string,
    featured: boolean
) => {
    return Prisma.assetListing.update({
        where: { id: listingId },
        data: { featuredAt: featured ? new Date() : null },
    });
};

export const setMonthlyStaffPick = async (
    listingId: string,
    staffId: string,
    month = currentMonthKey()
) => {
    await Prisma.assetListing.updateMany({
        where: { staffPickMonth: month, id: { not: listingId } },
        data: {
            staffPickedAt: null,
            staffPickMonth: null,
            staffPickedById: null,
            staffPickPublishedAt: null,
        },
    });
    return Prisma.assetListing.update({
        where: { id: listingId },
        data: {
            staffPickedAt: new Date(),
            staffPickMonth: month,
            staffPickedById: staffId,
            staffPickPublishedAt: null,
        },
    });
};

export const clearMonthlyStaffPick = async (listingId: string) => {
    return Prisma.assetListing.update({
        where: { id: listingId },
        data: {
            staffPickedAt: null,
            staffPickMonth: null,
            staffPickedById: null,
            staffPickPublishedAt: null,
        },
    });
};

export const publishMonthlyStaffPick = async (month = currentMonthKey()) => {
    const listing = await Prisma.assetListing.findFirst({
        where: {
            status: "APPROVED",
            staffPickMonth: month,
            staffPickedAt: { not: null },
            staffPickPublishedAt: null,
        },
    });
    if (!listing || !container.client.isReady()) return { sent: 0, listingId: null };

    const guilds = await getAllGuilds();
    const channelIds = new Set<string>();
    for (const guild of guilds) {
        const staffServers = guild.staffDepartmentConfig?.staffServers;
        const allStaffLog = staffServers?.allStaffLogChannelId;
        const marketplaceLog = staffServers?.departmentServers?.marketplace?.logChannelId;
        if (allStaffLog) channelIds.add(allStaffLog);
        if (marketplaceLog) channelIds.add(marketplaceLog);
    }

    const heading = new ContainerBuilder().addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            `# Monthly staff-picked asset\n-# ${month} - Selected by <@${listing.staffPickedById ?? "unknown"}>`
        )
    );
    const preview = buildAssetListingPreview({
        id: listing.id,
        title: listing.title,
        description: listing.shortDescription ?? listing.description,
        priceUsd: listing.priceUsd,
        category: listing.category,
        assetType: listing.assetType,
        sellerId: listing.sellerId,
        thumbnailUrl: listing.thumbnailUrl,
        sourceLabel: "Monthly staff pick",
    });

    let sent = 0;
    for (const channelId of channelIds) {
        const channel: unknown =
            container.client.channels.cache.get(channelId) ??
            (await container.client.channels.fetch(channelId).catch(() => null));
        if (!isTextBasedChannel(channel) || !canSendMessage(channel)) continue;
        try {
            await channel.send({
                components: [heading, ...preview],
                flags: "IsComponentsV2",
            });
            sent += 1;
        } catch (error) {
            console.error(`Failed to publish monthly staff pick to ${channelId}:`, error);
        }
    }

    if (sent > 0) {
        await Prisma.assetListing.update({
            where: { id: listing.id },
            data: { staffPickPublishedAt: new Date() },
        });
    }
    return { sent, listingId: listing.id };
};
