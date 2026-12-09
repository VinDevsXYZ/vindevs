import { Prisma, generateId } from "@utils/prisma";
import { getAllGuilds } from "@/services/GuildService";
import { container } from "@sapphire/framework";
import { getFlaggedUserIds } from "@/community/safety";
import { FetchPost } from "./functions/PostManager";
import { unpublishMarketplacePostNetwork } from "./functions/PostManager";
import { postMarketplaceReviewPreview } from "@/services/MarketplaceService/functions/Posts/postReviewPreview";
import {
    getSkillRoleLabel,
    resolveSkillRoleKey,
    userHasSkillRole,
    listSkillRoles,
} from "@/services/SkillRoleService";
import {
    getSkillRoleFamilyKey,
    type SkillRoleFamilyKey,
} from "@/services/SkillRoleService/config";
import { MARKETPLACE_CATEGORY_PRESETS } from "./config";
import { getDecorationConfig } from "@/services/ExperienceService";
import { backfillMarketplaceCreatedAt } from "@/services/MarketplaceService/utils/backfillCreatedAt";
import { recordMarketplaceHistory } from "@/services/MarketplaceService/userData";
import Configuration from "@/Configuration";
import { sanitizeDisplayName, sanitizeUserText } from "@/utils/textFilter";
import {
    appendVisibleGuildFieldFilters,
    getHiddenGuildIds,
    isHiddenGuildId,
} from "@/services/GuildVisibilityService";
import { WEB_EDITABLE_MARKETPLACE_POST_STATUSES } from "@/services/MarketplaceService/constants";
import { fetchMarketplaceSignalStateMap } from "@/services/MarketplaceSignalService";
import {
    fetchPublicPortfolioReferences,
    type PublicPortfolioReference,
} from "@/services/MarketplaceReachabilityService";

const DEFAULT_PAGE_SIZE = 12;
const MARKETPLACE_QUERY_CACHE_TTL_MS = 7_500;
const MARKETPLACE_LIGHTWEIGHT_QUERY_CACHE_TTL_MS = 60_000;
// Filter facets scan every approved listing. They change only when marketplace
// writes clear the read caches, so avoid repeating that scan every 30 seconds.
const MARKETPLACE_FILTER_CACHE_TTL_MS = 5 * 60_000;
const MARKETPLACE_QUERY_CACHE_MAX_ENTRIES = 250;

const marketplaceQueryCache = new Map<
    string,
    { expiresAt: number; value: MarketplaceQueryResult }
>();
const marketplaceQueryInFlight = new Map<
    string,
    Promise<MarketplaceQueryResult>
>();
let marketplaceFilterCache: {
    expiresAt: number;
    value: MarketplaceFilters;
} | null = null;
let marketplaceFilterInFlight: Promise<MarketplaceFilters> | null = null;

const buildMarketplaceQueryCacheKey = (
    options: MarketplaceQueryOptions,
    bookmarkedPostIds?: Set<string>,
) =>
    JSON.stringify({
        page: options.page ?? 1,
        pageSize: options.pageSize ?? DEFAULT_PAGE_SIZE,
        postId: options.postId ?? null,
        authorId: options.authorId ?? null,
        destination: options.destination ?? null,
        role: options.role ?? null,
        family: options.family ?? null,
        origin: options.origin ?? null,
        category: options.category ?? null,
        listingIntent: options.listingIntent ?? null,
        audience: options.audience ?? null,
        orgId: options.orgId ?? null,
        verification: options.verification ?? null,
        search: options.search ?? null,
        priceCurrency: options.priceCurrency ?? null,
        priceMin: Number.isFinite(options.priceMin) ? options.priceMin : null,
        priceMax: Number.isFinite(options.priceMax) ? options.priceMax : null,
        sort: options.sort ?? null,
        lightweight: options.lightweight === true,
        bookmarks: bookmarkedPostIds
            ? Array.from(bookmarkedPostIds).sort()
            : [],
    });

const clearMarketplaceReadCaches = () => {
    marketplaceQueryCache.clear();
    marketplaceFilterCache = null;
};

const pruneMarketplaceQueryCache = () => {
    const now = Date.now();
    for (const [key, entry] of marketplaceQueryCache.entries()) {
        if (entry.expiresAt <= now) {
            marketplaceQueryCache.delete(key);
        }
    }

    while (marketplaceQueryCache.size > MARKETPLACE_QUERY_CACHE_MAX_ENTRIES) {
        const oldestKey = marketplaceQueryCache.keys().next().value;
        if (!oldestKey) break;
        marketplaceQueryCache.delete(oldestKey);
    }
};

const normalizeUrl = (value: unknown) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
    return trimmed;
};

export type MarketplaceFilters = {
    destinations: Array<{ id: string; name: string }>;
    roles: string[];
    roleLabels: Record<string, string>;
    categories: string[];
    origins: string[];
};

export type MarketplaceQueryOptions = {
    page?: number;
    pageSize?: number;
    postId?: string;
    authorId?: string;
    destination?: string;
    role?: string;
    family?: SkillRoleFamilyKey;
    origin?: string;
    category?: string;
    listingIntent?: "hiring" | "for-hire";
    audience?: "c2c" | "b2c" | "b2b";
    orgId?: string;
    verification?: "verified" | "unverified";
    search?: string;
    priceCurrency?: "usd" | "robux" | "percentage";
    priceMin?: number;
    priceMax?: number;
    sort?: "relevance" | "newest" | "price-low" | "price-high";
    lightweight?: boolean;
    /** Hydrate an explicit id set (shortlist). Still guild-scoped. */
    postIds?: string[];
    /**
     * post_role stores either the role KEY or its LABEL depending on the write
     * path, so a caller matching a known role must pass both spellings. `role`
     * (singular) stays exact-equality for existing callers.
     */
    roles?: string[];
    /** Defaults to Approved-only when omitted. */
    statuses?: string[];
};

export type MarketplacePostView = {
    id: string;
    title: string;
    description: string;
    shortDescription: string;
    intentLabel: string;
    headline: string;
    category: string | null;
    categoryLabel: string | null;
    audience: "c2c" | "b2c" | "b2b" | null;
    audienceLabel: string | null;
    orgId: string | null;
    orgName: string | null;
    role: string | null;
    roleLabel: string | null;
    origin: string;
    sourceGuildName: string | null;
    author: {
        id: string;
        tag: string;
        avatarUrl: string;
    };
    trust?: {
        identityLinked: boolean;
        robloxVerified: boolean;
        responseTimeLabel: string | null;
        /** Median hours behind responseTimeLabel; null when there is no data. */
        responseTimeHours?: number | null;
    };
    flagged: boolean;
    payment: {
        method: string | null;
        methods: string[];
        usd: string | null;
        robux: string | null;
        percentage: string | null;
    };
    paymentSummary: string;
    paymentDetails: Array<{ label: string; value: string }>;
    premium: {
        active: boolean;
        color: string | null;
        tier?: string | null;
        expiresAt?: Date | null;
    };
    deliveries: Array<{
        guildId: string;
        guildName: string;
        iconUrl: string | null;
        channelId: string;
        messageId: string;
        url: string;
    }>;
    deliveryCount: number;
    deliveryLabel: string;
    messageUrl: string | null;
    thumbnailUrl: string | null;
    guildId: string | null;
    sourceGuildId: string | null;
    portfolio?: {
        id: string | null;
        slug: string | null;
        title: string | null;
        tagline: string | null;
        availability: string | null;
        rateCard: string | null;
        url: string;
        external: boolean;
        thumbnailUrl: string | null;
    } | null;
    createdAt: Date | null;
    postedLabel: string;
    bookmarked?: boolean;
    signals: {
        views: number;
        saves: number;
        responses: number;
        deals: number;
        lastActivityAt: Date | null;
    };
    boost: {
        active: boolean;
        tier: string | null;
        boostedUntil: Date | null;
    };
    decoration?: {
        id: string;
        label: string;
        accent: string;
        background: string;
        preview?: string | null;
        motion?: string | null;
    } | null;
    verification: "verified" | "unverified" | null;
};

export type MarketplaceQueryResult = {
    posts: MarketplacePostView[];
    page: number;
    pageSize: number;
    total: number;
    pageCount: number;
    hasNext: boolean;
    hasPrevious: boolean;
};

const resolveMarketplaceSearchAuthorIds = async (
    search: string | undefined,
) => {
    const query = search?.trim();
    if (!query) return [];
    const snapshots = await Prisma.userIdentitySnapshot.findMany({
        where: {
            username: {
                contains: query,
                mode: "insensitive",
            },
        },
        select: { userId: true },
        distinct: ["userId"],
        take: 100,
    });
    return snapshots.map((snapshot) => snapshot.userId);
};

const buildWhereClause = (
    options: MarketplaceQueryOptions,
    searchAuthorIds: string[] = [],
) => {
    const where: Record<string, unknown> = {
        post_status: options.statuses?.length
            ? { in: options.statuses }
            : "Approved",
    };

    const filters: Record<string, unknown>[] = [];
    const hiddenGuildIds = getHiddenGuildIds();

    if (options.postId) {
        filters.push({ post_id: options.postId });
    }

    if (options.postIds?.length) {
        filters.push({ post_id: { in: options.postIds } });
    }

    if (options.roles?.length) {
        filters.push({ post_role: { in: options.roles } });
    }

    if (options.authorId) {
        filters.push({ author_id: options.authorId });
    }

    if (options.role) {
        filters.push({ post_role: options.role });
    }

    if (options.family) {
        const familyRoles = listSkillRoles()
            .filter(
                (role) => getSkillRoleFamilyKey(role.key) === options.family,
            )
            .flatMap((role) => [role.key, role.label]);
        if (familyRoles.length) {
            filters.push({ post_role: { in: familyRoles } });
        }
    }

    // Older listings use their specialty as the category. The listing page
    // treats those as job posts and lets visitors apply to them.
    if (options.listingIntent === "hiring") {
        filters.push({
            OR: [
                { post_category: null },
                {
                    post_category: {
                        notIn: ["for-hire", "assets"],
                        mode: "insensitive",
                    },
                },
            ],
        });
    } else if (options.listingIntent === "for-hire") {
        filters.push({
            post_category: { equals: "for-hire", mode: "insensitive" },
        });
    } else if (options.category) {
        filters.push({ post_category: options.category });
    }

    // Audience segment (c2c/b2c/b2b). Equality hits the
    // [post_status, post_audience, createdAt] composite index. Legacy rows with
    // null audience never match a segment (they only appear in the default feed).
    if (options.audience) {
        filters.push({ post_audience: options.audience });
    }

    if (options.orgId) {
        filters.push({ post_org_id: options.orgId });
    }

    if (options.origin) {
        filters.push({ origin: options.origin });
    }

    if (options.destination) {
        filters.push({
            OR: [
                {
                    deliveries: {
                        some: {
                            guildId: options.destination,
                        },
                    },
                },
                { guildId: options.destination },
                { sourceGuildId: options.destination },
            ],
        });
    }

    if (options.search) {
        const searchTokens = options.search
            .split(/\s+/)
            .map((token) => token.trim())
            .filter(Boolean)
            .slice(0, 6);
        const searchableFields = (token: string) => [
            {
                post_title: {
                    contains: token,
                    mode: "insensitive",
                },
            },
            {
                post_description: {
                    contains: token,
                    mode: "insensitive",
                },
            },
            {
                post_role: {
                    contains: token,
                    mode: "insensitive",
                },
            },
            {
                post_category: {
                    contains: token,
                    mode: "insensitive",
                },
            },
            {
                payment_method: {
                    contains: token,
                    mode: "insensitive",
                },
            },
        ];
        filters.push({
            OR: [
                {
                    AND: searchTokens.map((token) => ({
                        OR: searchableFields(token),
                    })),
                },
                ...(searchAuthorIds.length
                    ? [{ author_id: { in: searchAuthorIds } }]
                    : []),
            ],
        });
    }

    if (hiddenGuildIds.length) {
        filters.push({
            deliveries: {
                none: {
                    guildId: { in: hiddenGuildIds },
                },
            },
        });
    }

    if (filters.length) {
        where.AND = filters;
    }

    return appendVisibleGuildFieldFilters(where, ["guildId", "sourceGuildId"]);
};

const getDiscordDefaultAvatarUrl = (userId: string): string => {
    try {
        return `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(userId) >> 22n) % 6}.png`;
    } catch {
        return "https://cdn.discordapp.com/embed/avatars/0.png";
    }
};

const fetchAuthorDirectory = async (authorIds: string[]) => {
    const sapphire = container.client;
    const uniqueAuthorIds = Array.from(new Set(authorIds));
    const directory = new Map<
        string,
        {
            username: string;
            discriminator?: string | null;
            avatarUrl?: string | null;
        }
    >();
    const clientReady = sapphire?.isReady() ?? false;

    const snapshots = uniqueAuthorIds.length
        ? await Prisma.userIdentitySnapshot.findMany({
              where: { userId: { in: uniqueAuthorIds } },
              orderBy: { capturedAt: "desc" },
          })
        : [];
    for (const snapshot of snapshots) {
        if (directory.has(snapshot.userId)) continue;
        directory.set(snapshot.userId, {
            username: snapshot.username ?? "Unknown User",
            discriminator: null,
            avatarUrl: normalizeUrl(snapshot.avatarUrl),
        });
    }

    await Promise.all(
        uniqueAuthorIds.map(async (authorId) => {
            if (!clientReady) {
                if (!directory.has(authorId)) {
                    directory.set(authorId, {
                        username: "Unknown User",
                        discriminator: null,
                        avatarUrl: null,
                    });
                }
                return;
            }
            try {
                const user =
                    sapphire.users.cache.get(authorId) ??
                    (await sapphire.users.fetch(authorId));
                if (user) {
                    directory.set(authorId, {
                        username: user.username,
                        discriminator: user.discriminator,
                        avatarUrl: user.displayAvatarURL({
                            extension: "png",
                            size: 128,
                        }),
                    });
                } else {
                    if (!directory.has(authorId)) {
                        directory.set(authorId, {
                            username: "Unknown User",
                            discriminator: null,
                            avatarUrl: null,
                        });
                    }
                }
            } catch {
                if (!directory.has(authorId)) {
                    directory.set(authorId, {
                        username: "Unknown User",
                        discriminator: null,
                        avatarUrl: null,
                    });
                }
            }
        }),
    );

    return directory;
};

const fetchAuthorDirectoryLite = async (authorIds: string[]) => {
    const uniqueAuthorIds = Array.from(new Set(authorIds));
    const directory = new Map<
        string,
        {
            username: string;
            discriminator?: string | null;
            avatarUrl?: string | null;
        }
    >();
    if (!uniqueAuthorIds.length) return directory;
    const snapshots = await Prisma.userIdentitySnapshot.findMany({
        where: { userId: { in: uniqueAuthorIds } },
        select: {
            userId: true,
            username: true,
            avatarUrl: true,
            capturedAt: true,
        },
        orderBy: { capturedAt: "desc" },
    });
    for (const snapshot of snapshots) {
        if (directory.has(snapshot.userId)) continue;
        directory.set(snapshot.userId, {
            username:
                snapshot.username ?? `User ${snapshot.userId.slice(0, 6)}`,
            discriminator: null,
            avatarUrl: normalizeUrl(snapshot.avatarUrl),
        });
    }
    for (const authorId of uniqueAuthorIds) {
        if (!directory.has(authorId)) {
            directory.set(authorId, {
                username: `User ${authorId.slice(0, 6)}`,
                discriminator: null,
                avatarUrl: null,
            });
        }
    }
    return directory;
};

type MarketplaceTrustSignals = {
    identityLinked: boolean;
    robloxVerified: boolean;
    responseTimeLabel: string | null;
    /**
     * The same median the label is formatted from, kept as a number so callers
     * can rank on it. The label alone is lossy, 60h and 84h both read "3d".
     */
    responseTimeHours: number | null;
};

const marketplaceTrustSignalCache = new Map<
    string,
    {
        expiresAt: number;
        value: Map<string, MarketplaceTrustSignals>;
    }
>();
const marketplaceTrustSignalInFlight = new Map<
    string,
    Promise<Map<string, MarketplaceTrustSignals>>
>();

const formatCreatorResponseTime = (hours: number | null) => {
    if (hours === null || !Number.isFinite(hours)) return null;
    if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
    if (hours < 48) return `${Math.max(1, Math.round(hours))}h`;
    return `${Math.max(1, Math.round(hours / 24))}d`;
};

const fetchMarketplaceTrustSignalsUncached = async (authorIds: string[]) => {
    const uniqueAuthorIds = Array.from(new Set(authorIds.filter(Boolean)));
    const signals = new Map<string, MarketplaceTrustSignals>();
    if (!uniqueAuthorIds.length) return signals;

    const [profiles, identities, recentCases] = await Promise.all([
        Prisma.userProfile
            .findMany({
                where: { discordId: { in: uniqueAuthorIds } },
                select: { discordId: true, robloxId: true },
            })
            .catch(() => []),
        Prisma.authIdentity
            .findMany({
                where: { userId: { in: uniqueAuthorIds } },
                select: { userId: true },
            })
            .catch(() => []),
        Prisma.middlemanCase
            .findMany({
                where: {
                    OR: [
                        { developerId: { in: uniqueAuthorIds } },
                        { clientId: { in: uniqueAuthorIds } },
                    ],
                },
                orderBy: { updatedAt: "desc" },
                take: 160,
                select: { id: true, clientId: true, developerId: true },
            })
            .catch(() => []),
    ]);
    const linkedIdentityIds = new Set(identities.map((row) => row.userId));
    const robloxIds = new Set(
        profiles
            .filter((profile) => Boolean(profile.robloxId?.trim()))
            .map((profile) => profile.discordId),
    );
    const messages = recentCases.length
        ? await Prisma.middlemanMessage
              .findMany({
                  where: {
                      caseId: { in: recentCases.map((entry) => entry.id) },
                  },
                  orderBy: { createdAt: "asc" },
                  take: 2400,
                  select: {
                      caseId: true,
                      authorId: true,
                      createdAt: true,
                  },
              })
              .catch(() => [])
        : [];
    const caseById = new Map(recentCases.map((entry) => [entry.id, entry]));
    const messagesByCase = new Map<
        string,
        Array<{ authorId: string; createdAt: Date }>
    >();
    for (const message of messages) {
        const bucket = messagesByCase.get(message.caseId) ?? [];
        bucket.push({
            authorId: message.authorId,
            createdAt: message.createdAt,
        });
        messagesByCase.set(message.caseId, bucket);
    }
    const responseHoursByAuthor = new Map<string, number[]>();
    for (const [caseId, caseMessages] of messagesByCase) {
        const caseRecord = caseById.get(caseId);
        if (!caseRecord) continue;
        const participants = new Set([
            caseRecord.clientId,
            caseRecord.developerId,
        ]);
        for (let index = 1; index < caseMessages.length; index += 1) {
            const previous = caseMessages[index - 1];
            const current = caseMessages[index];
            if (
                previous.authorId === current.authorId ||
                !participants.has(previous.authorId) ||
                !participants.has(current.authorId) ||
                !uniqueAuthorIds.includes(current.authorId)
            ) {
                continue;
            }
            const hours =
                (current.createdAt.getTime() - previous.createdAt.getTime()) /
                (1000 * 60 * 60);
            if (hours < 0 || hours > 24 * 30) continue;
            const bucket = responseHoursByAuthor.get(current.authorId) ?? [];
            bucket.push(hours);
            responseHoursByAuthor.set(current.authorId, bucket);
        }
    }

    for (const authorId of uniqueAuthorIds) {
        const responseHours = (responseHoursByAuthor.get(authorId) ?? []).sort(
            (left, right) => left - right,
        );
        const midpoint = Math.floor(responseHours.length / 2);
        const medianHours = responseHours.length
            ? responseHours.length % 2
                ? responseHours[midpoint]
                : (responseHours[midpoint - 1] + responseHours[midpoint]) / 2
            : null;
        signals.set(authorId, {
            identityLinked: linkedIdentityIds.has(authorId),
            robloxVerified: robloxIds.has(authorId),
            responseTimeLabel: formatCreatorResponseTime(medianHours),
            responseTimeHours: medianHours,
        });
    }
    return signals;
};

const fetchMarketplaceTrustSignals = async (authorIds: string[]) => {
    const uniqueAuthorIds = Array.from(
        new Set(authorIds.filter(Boolean)),
    ).sort();
    if (!uniqueAuthorIds.length) {
        return new Map<string, MarketplaceTrustSignals>();
    }
    const key = uniqueAuthorIds.join(":");
    const cached = marketplaceTrustSignalCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    const pending = marketplaceTrustSignalInFlight.get(key);
    if (pending) return pending;

    const request = fetchMarketplaceTrustSignalsUncached(uniqueAuthorIds)
        .then((value) => {
            marketplaceTrustSignalCache.set(key, {
                expiresAt: Date.now() + 60_000,
                value,
            });
            for (const [cacheKey, entry] of marketplaceTrustSignalCache) {
                if (entry.expiresAt <= Date.now()) {
                    marketplaceTrustSignalCache.delete(cacheKey);
                }
            }
            while (marketplaceTrustSignalCache.size > 100) {
                const oldestKey = marketplaceTrustSignalCache
                    .keys()
                    .next().value;
                if (!oldestKey) break;
                marketplaceTrustSignalCache.delete(oldestKey);
            }
            return value;
        })
        .finally(() => marketplaceTrustSignalInFlight.delete(key));
    marketplaceTrustSignalInFlight.set(key, request);
    return request;
};

// Batch-resolve organization names for post attribution (b2c/b2b listings).
// Plain findMany avoids depending on VinDB relation-include behavior.
const fetchOrgDirectory = async (
    orgIds: Array<string | null | undefined>,
): Promise<Map<string, string>> => {
    const ids = Array.from(
        new Set(orgIds.filter((id): id is string => Boolean(id))),
    );
    if (!ids.length) return new Map();
    const orgs = await Prisma.organization.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
    });
    return new Map(orgs.map((o) => [o.id, o.name]));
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
    if (cleaned.length <= 220) return cleaned;
    return `${cleaned.slice(0, 220).trim()}…`;
};

const formatIntentLabel = (
    category: string | null,
    categoryLabel: string | null,
) => {
    if (!category) return "Listing";
    if (category === "hiring") return "Hiring";
    if (category === "for-hire") return "For Hire";
    return categoryLabel ?? category.replace(/-/g, " ");
};

/**
 * True when the category label only restates the role, so pairing them would
 * produce a card eyebrow that says the same word twice: "Design - Designer",
 * "Building - Builder", "Animation - Animator", "3D Modeling - Modeler",
 * "VFX - VFX Artist". Matches on a shared 5-character stem (design/designer,
 * build/builder, anima/animator, model/modeling) or on an exact short word so
 * "VFX" is caught too. "Programming - Scripter" and "Audio - Sound Designer"
 * share no stem and are left intact, because there the category adds something.
 */
const categoryRestatesRole = (intentLabel: string, roleLabel: string) => {
    const words = (value: string) =>
        value
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter(Boolean);
    const categoryWords = words(intentLabel);
    const roleWords = words(roleLabel);
    return categoryWords.some((categoryWord) =>
        roleWords.some((roleWord) => {
            if (categoryWord === roleWord) return categoryWord.length >= 3;
            let shared = 0;
            while (
                shared < categoryWord.length &&
                shared < roleWord.length &&
                categoryWord[shared] === roleWord[shared]
            ) {
                shared += 1;
            }
            return shared >= 5;
        }),
    );
};

const formatHeadline = (
    intentLabel: string,
    roleLabel: string | null,
    category: string | null,
) => {
    if (!roleLabel) return intentLabel;
    if (category === "hiring") return `Hiring for ${roleLabel}`;
    if (category === "for-hire") return `${roleLabel} available for hire`;
    if (categoryRestatesRole(intentLabel, roleLabel)) return roleLabel;
    return `${intentLabel} - ${roleLabel}`;
};

const coerceNumber = (value: string) => {
    const normalized = value.replace(/,/g, "").trim();
    if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
    const numberValue = Number(normalized);
    return Number.isFinite(numberValue) ? numberValue : null;
};

export const parseComparablePaymentValue = (value: string | null | undefined) => {
    if (!value) return null;
    const normalized = value.replace(/,/g, "").trim();
    const direct = coerceNumber(normalized);
    if (direct !== null) return direct;
    const match = normalized.match(/\d+(?:\.\d+)?/);
    if (!match) return null;
    const parsed = Number(match[0]);
    return Number.isFinite(parsed) ? parsed : null;
};

const formatNumber = new Intl.NumberFormat("en-US");

const formatPaymentValue = (
    value: string | null,
    prefix: string,
    suffix = "",
) => {
    if (!value) return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed.includes(prefix) || (suffix && trimmed.includes(suffix))) {
        return trimmed;
    }
    const numeric = coerceNumber(trimmed);
    if (numeric === null) return trimmed;
    return `${prefix}${formatNumber.format(numeric)}${suffix}`;
};

const formatPercentage = (value: string | null) => {
    if (!value) return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed.includes("%")) return trimmed;
    const numeric = coerceNumber(trimmed);
    if (numeric === null) return trimmed;
    return `${formatNumber.format(numeric)}%`;
};

const parsePaymentMethods = (value: string | null | undefined) =>
    value
        ? value
              .split(",")
              .map((entry) => entry.trim())
              .filter((entry) => entry.length > 0)
        : [];

const buildPaymentDetails = (payment: {
    method: string | null;
    methods: string[];
    usd: string | null;
    robux: string | null;
    percentage: string | null;
}) => {
    const details: Array<{ label: string; value: string }> = [];
    if (payment.methods.length) {
        details.push({
            label: payment.methods.length > 1 ? "Methods" : "Method",
            value: payment.methods.join(", "),
        });
    }
    const usd = formatPaymentValue(payment.usd, "$");
    if (usd) {
        details.push({ label: "USD", value: usd });
    }
    const robux = formatPaymentValue(payment.robux, "R$");
    if (robux) {
        details.push({ label: "Robux", value: robux });
    }
    const percentage = formatPercentage(payment.percentage);
    if (percentage) {
        details.push({ label: "Percentage", value: percentage });
    }
    return details;
};

const buildPaymentSummary = (payment: {
    method: string | null;
    methods: string[];
    usd: string | null;
    robux: string | null;
    percentage: string | null;
}) => {
    const parts: string[] = [];
    if (payment.methods.length) parts.push(payment.methods.join(" / "));
    const usd = formatPaymentValue(payment.usd, "$");
    if (usd) parts.push(usd);
    const robux = formatPaymentValue(payment.robux, "R$");
    if (robux) parts.push(robux);
    const percentage = formatPercentage(payment.percentage);
    if (percentage) parts.push(percentage);
    return parts.join(" - ");
};

const formatPostedLabel = (date: Date | null) => {
    if (!date) return "Recently added";
    return date.toLocaleDateString("en-US");
};

type PremiumProfileLite = {
    discordId: string;
    premiumTier: string | null;
    premiumExpiresAt: Date | null;
};

type MarketplaceDeliveryRecord = {
    guildId: string;
    channelId: string;
    messageId: string;
};

type MarketplacePortfolioRecord = {
    id: string;
    slug: string;
    title: string | null;
    tagline: string | null;
    availability: string | null;
    rateCard: string | null;
    thumbnailUrl: string | null;
};

const fetchActivePremiumProfiles = async (
    limitToIds?: string[],
): Promise<Map<string, PremiumProfileLite>> => {
    const now = new Date();
    const where: any = {
        premiumAccess: true,
        OR: [{ premiumExpiresAt: null }, { premiumExpiresAt: { gt: now } }],
    };
    if (limitToIds?.length) {
        where.discordId = { in: Array.from(new Set(limitToIds)) };
    }
    const records = await Prisma.userProfile.findMany({
        where,
        select: {
            discordId: true,
            premiumTier: true,
            premiumExpiresAt: true,
        },
    });
    return new Map(
        records.map((profile) => [
            profile.discordId,
            {
                discordId: profile.discordId,
                premiumTier: profile.premiumTier ?? null,
                premiumExpiresAt: profile.premiumExpiresAt ?? null,
            },
        ]),
    );
};

type MarketplacePostRecord = {
    post_id: string;
    author_id: string;
    post_title: string | null;
    post_description: string | null;
    post_thumbnail: string | null;
    portfolioUrl: string | null;
    post_category: string | null;
    post_role: string | null;
    post_audience: string | null;
    post_org_id: string | null;
    post_message_url: string | null;
    payment_method: string | null;
    payment_usd: string | null;
    payment_robux: string | null;
    payment_percentage: string | null;
    premium_colour: string | null;
    decorationId: string | null;
    guildId: string | null;
    origin: string | null;
    sourceGuildId: string | null;
    createdAt: Date | null;
    viewCount?: number | null;
    saveCount?: number | null;
    responseCount?: number | null;
    dealCount?: number | null;
    lastActivityAt?: Date | null;
    boostedUntil?: Date | null;
    boostTier?: string | null;
    boostSource?: string | null;
    deliveries: MarketplaceDeliveryRecord[];
    attachedPortfolio: MarketplacePortfolioRecord | null;
    premiumProfile?: PremiumProfileLite | null;
};

type MarketplaceViewContext = {
    guildMap: Map<string, string>;
    flaggedUserIds: Set<string>;
    premiumProfiles: Map<string, PremiumProfileLite>;
    authorDirectory: Map<
        string,
        {
            username: string;
            discriminator?: string | null;
            avatarUrl?: string | null;
        }
    >;
    trustByAuthor?: Map<string, MarketplaceTrustSignals>;
    bookmarkedPostIds?: Set<string>;
    verificationByPost?: Map<string, "verified" | "unverified" | null>;
    publicPortfolios?: Map<string, PublicPortfolioReference>;
    orgDirectory?: Map<string, string>;
};

export const MARKETPLACE_AUDIENCES = ["c2c", "b2c", "b2b"] as const;
export type MarketplaceAudience = (typeof MARKETPLACE_AUDIENCES)[number];
export const AUDIENCE_LABELS: Record<MarketplaceAudience, string> = {
    c2c: "Community",
    b2c: "Talent",
    b2b: "Studios",
};
export const normalizeAudience = (
    value: unknown,
): MarketplaceAudience | null =>
    typeof value === "string" &&
    (MARKETPLACE_AUDIENCES as readonly string[]).includes(value)
        ? (value as MarketplaceAudience)
        : null;

const buildMarketplacePostView = (
    post: MarketplacePostRecord,
    {
        guildMap,
        flaggedUserIds,
        premiumProfiles,
        authorDirectory,
        trustByAuthor,
        bookmarkedPostIds,
        verificationByPost,
        publicPortfolios,
        orgDirectory,
    }: MarketplaceViewContext,
): MarketplacePostView => {
    const baseUrl = Configuration.webApp.baseUrl.replace(/\/+$/, "");
    const authorProfile = authorDirectory.get(post.author_id) ?? {
        username: "Unknown User",
        discriminator: null,
    };
    const trust = trustByAuthor?.get(post.author_id) ?? {
        identityLinked: false,
        robloxVerified: false,
        responseTimeLabel: null,
    };
    const safeAuthorName =
        sanitizeDisplayName(authorProfile.username) || authorProfile.username;
    const discriminator = authorProfile.discriminator;
    const isStubDiscriminator =
        !discriminator || discriminator === "0" || discriminator === "0000";
    const authorTag = isStubDiscriminator
        ? safeAuthorName
        : `${safeAuthorName}#${discriminator}`;

    const deliveries =
        post.deliveries?.map((delivery) => ({
            guildId: delivery.guildId,
            guildName: guildMap.get(delivery.guildId) ?? delivery.guildId,
            iconUrl:
                container.client?.guilds?.cache
                    .get(delivery.guildId)
                    ?.iconURL({ extension: "png", size: 64 }) ?? null,
            channelId: delivery.channelId,
            messageId: delivery.messageId,
            url: `https://discord.com/channels/${delivery.guildId}/${delivery.channelId}/${delivery.messageId}`,
        })) ?? [];

    const rawCategory = post.post_category
        ? post.post_category.toLowerCase()
        : null;
    const categoryLabel = rawCategory
        ? rawCategory
              .replace(/-/g, " ")
              .replace(/(^|\s)\S/g, (match) => match.toUpperCase())
        : null;
    const decorationConfig = post.decorationId
        ? getDecorationConfig(post.decorationId)
        : null;

    const audience = normalizeAudience(post.post_audience);
    const audienceLabel = audience ? AUDIENCE_LABELS[audience] : null;
    const orgId = post.post_org_id ?? null;
    const orgName = orgId ? (orgDirectory?.get(orgId) ?? null) : null;

    const rawRole = post.post_role ?? null;
    const normalizedRole = rawRole ? resolveSkillRoleKey(rawRole) : null;
    const roleLabel = normalizedRole
        ? getSkillRoleLabel(normalizedRole)
        : rawRole;
    const premiumProfile =
        post.premiumProfile ?? premiumProfiles.get(post.author_id);

    const paymentMethods = parsePaymentMethods(post.payment_method);
    const payment = {
        method: paymentMethods.length ? paymentMethods.join(", ") : null,
        methods: paymentMethods,
        usd: post.payment_usd?.trim() || null,
        robux: post.payment_robux?.trim() || null,
        percentage: post.payment_percentage?.trim() || null,
    };
    const paymentSummary = buildPaymentSummary(payment) || "Payment on request";
    const paymentDetails = buildPaymentDetails(payment);
    const deliveryCount = deliveries.length;
    const deliveryLabel =
        deliveryCount > 0
            ? `${deliveryCount.toLocaleString("en-US")} guild${
                  deliveryCount === 1 ? "" : "s"
              } reached`
            : "Awaiting delivery";
    const intentLabel = formatIntentLabel(rawCategory, categoryLabel);
    const headline = formatHeadline(
        intentLabel,
        roleLabel ?? null,
        rawCategory,
    );
    const postedLabel = formatPostedLabel(post.createdAt ?? null);
    const sourceGuildName = post.sourceGuildId
        ? (guildMap.get(post.sourceGuildId) ?? null)
        : null;
    const boostedUntil = post.boostedUntil ?? null;
    const boostActive = boostedUntil
        ? new Date(boostedUntil).getTime() > Date.now()
        : false;

    const safeTitle = sanitizeUserText(post.post_title ?? "Untitled");
    const safeDescription = sanitizeUserText(post.post_description ?? "");
    const sanitizedThumbnailUrl = normalizeUrl(post.post_thumbnail);
    const sanitizedPortfolioUrl = normalizeUrl(post.portfolioUrl);
    const internalPortfolio =
        post.attachedPortfolio && post.attachedPortfolio.slug
            ? {
                  id: post.attachedPortfolio.id,
                  slug: post.attachedPortfolio.slug,
                  title: post.attachedPortfolio.title
                      ? sanitizeUserText(post.attachedPortfolio.title)
                      : post.attachedPortfolio.title,
                  tagline: post.attachedPortfolio.tagline
                      ? sanitizeUserText(post.attachedPortfolio.tagline)
                      : post.attachedPortfolio.tagline,
                  availability: post.attachedPortfolio.availability ?? null,
                  rateCard: post.attachedPortfolio.rateCard ?? null,
                  url: `${baseUrl}/portfolios/${post.attachedPortfolio.slug}`,
                  external: false,
                  thumbnailUrl:
                      post.attachedPortfolio.thumbnailUrl &&
                      /^https?:\/\//i.test(post.attachedPortfolio.thumbnailUrl)
                          ? post.attachedPortfolio.thumbnailUrl
                          : null,
              }
            : null;
    const fallbackPortfolio = sanitizedPortfolioUrl
        ? {
              id: null,
              slug: null,
              title: "Portfolio",
              tagline: "External showcase link",
              availability: null,
              rateCard: null,
              url: sanitizedPortfolioUrl,
              external: true,
              thumbnailUrl: null,
          }
        : null;
    const publicPortfolio = publicPortfolios?.get(post.author_id);
    const discoveredPortfolio = publicPortfolio
        ? {
              id: publicPortfolio.id,
              slug: publicPortfolio.slug,
              title: publicPortfolio.title,
              tagline: publicPortfolio.tagline,
              availability: publicPortfolio.availability,
              rateCard: publicPortfolio.rateCard,
              url: publicPortfolio.url,
              external: false,
              thumbnailUrl: publicPortfolio.thumbnailUrl ?? null,
          }
        : null;
    // Internal portfolio first. The creator-supplied external URL used to take
    // priority, which pointed the buyer's first click OFF the platform, an
    // arbitrary link (often a Discord invite) shown before any protected
    // request exists. The VinDevs portfolio keeps the journey, and the
    // protected hire flow, on the page where the fee is earned.
    const portfolio =
        internalPortfolio ?? discoveredPortfolio ?? fallbackPortfolio;

    const verification =
        verificationByPost?.get(post.post_id) ??
        (rawCategory === "for-hire" ? "unverified" : null);

    return {
        id: post.post_id,
        title: safeTitle,
        description: safeDescription,
        shortDescription: summarizeDescription(safeDescription),
        intentLabel,
        headline,
        category: rawCategory,
        categoryLabel,
        audience,
        audienceLabel,
        orgId,
        orgName,
        role: normalizedRole,
        roleLabel,
        origin: post.origin ?? "Discord",
        sourceGuildName,
        author: {
            id: post.author_id,
            tag: authorTag,
            avatarUrl:
                authorProfile.avatarUrl ||
                getDiscordDefaultAvatarUrl(post.author_id),
        },
        trust,
        flagged: flaggedUserIds.has(post.author_id),
        payment,
        paymentSummary,
        paymentDetails,
        premium: {
            active: Boolean(premiumProfile),
            color: post.premium_colour ?? null,
            tier: premiumProfile?.premiumTier ?? null,
            expiresAt: premiumProfile?.premiumExpiresAt ?? null,
        },
        deliveries,
        deliveryCount,
        deliveryLabel,
        messageUrl: post.post_message_url ?? null,
        thumbnailUrl: sanitizedThumbnailUrl,
        guildId: post.guildId ?? null,
        sourceGuildId: post.sourceGuildId ?? null,
        portfolio,
        createdAt: post.createdAt ?? null,
        postedLabel,
        bookmarked: bookmarkedPostIds?.has(post.post_id) ?? false,
        signals: {
            views: post.viewCount ?? 0,
            saves: post.saveCount ?? 0,
            responses: post.responseCount ?? 0,
            deals: post.dealCount ?? 0,
            lastActivityAt: post.lastActivityAt ?? null,
        },
        boost: {
            active: boostActive,
            tier: post.boostTier ?? null,
            boostedUntil,
        },
        decoration: decorationConfig
            ? {
                  id: decorationConfig.id,
                  label: decorationConfig.label,
                  accent: decorationConfig.accent,
                  background: decorationConfig.background,
                  preview: decorationConfig.preview ?? null,
                  motion: decorationConfig.motion ?? "drift",
              }
            : null,
        verification,
    };
};

const resolveHireVerification = async (records: MarketplacePostRecord[]) => {
    const checks = new Map<string, { authorId: string; roleKey: string }>();
    const byPost = new Map<string, "verified" | "unverified" | null>();

    records.forEach((post) => {
        const category = post.post_category
            ? post.post_category.toLowerCase()
            : null;
        if (category !== "for-hire") {
            byPost.set(post.post_id, null);
            return;
        }
        const normalizedRole = post.post_role
            ? resolveSkillRoleKey(post.post_role)
            : "";
        if (!normalizedRole) {
            byPost.set(post.post_id, "unverified");
            return;
        }
        const key = `${post.author_id}:${normalizedRole}`;
        checks.set(key, { authorId: post.author_id, roleKey: normalizedRole });
    });

    const results = await Promise.all(
        Array.from(checks.entries()).map(async ([key, entry]) => {
            const hasRole = await userHasSkillRole(
                entry.authorId,
                entry.roleKey,
            );
            return [key, hasRole] as const;
        }),
    );
    const verifiedByAuthor = new Map(results);

    records.forEach((post) => {
        const category = post.post_category
            ? post.post_category.toLowerCase()
            : null;
        if (category !== "for-hire") return;
        const normalizedRole = post.post_role
            ? resolveSkillRoleKey(post.post_role)
            : "";
        if (!normalizedRole) return;
        const key = `${post.author_id}:${normalizedRole}`;
        const verified = verifiedByAuthor.get(key);
        byPost.set(post.post_id, verified ? "verified" : "unverified");
    });

    return byPost;
};

const queryMarketplacePostsUncached = async (
    options: MarketplaceQueryOptions,
    bookmarkedPostIds?: Set<string>,
): Promise<MarketplaceQueryResult> => {
    await backfillMarketplaceCreatedAt();

    const page = Math.max(1, options.page ?? 1);
    const pageSize = Math.min(
        50,
        Math.max(1, options.pageSize ?? DEFAULT_PAGE_SIZE),
    );
    const skip = (page - 1) * pageSize;

    const searchAuthorIds = await resolveMarketplaceSearchAuthorIds(
        options.search,
    );
    const where = buildWhereClause(options, searchAuthorIds) as any;
    const requiresInMemoryPagination = Boolean(
        options.verification ||
        options.priceCurrency ||
        Number.isFinite(options.priceMin) ||
        Number.isFinite(options.priceMax) ||
        options.sort === "price-low" ||
        options.sort === "price-high",
    );
    const useLightweightCards =
        Boolean(options.lightweight) && !requiresInMemoryPagination;
    if (useLightweightCards) {
        const startedAt = Date.now();
        const [total, records] = await Promise.all([
            Prisma.marketplacePost.count({ where }),
            Prisma.marketplacePost.findMany({
                where,
                select: {
                    post_id: true,
                    author_id: true,
                    post_title: true,
                    post_description: true,
                    post_thumbnail: true,
                    portfolioUrl: true,
                    post_category: true,
                    post_role: true,
                    post_audience: true,
                    post_org_id: true,
                    post_message_url: true,
                    payment_method: true,
                    payment_usd: true,
                    payment_robux: true,
                    payment_percentage: true,
                    premium_colour: true,
                    decorationId: true,
                    guildId: true,
                    origin: true,
                    sourceGuildId: true,
                    createdAt: true,
                    viewCount: true,
                    saveCount: true,
                    responseCount: true,
                    dealCount: true,
                    lastActivityAt: true,
                    boostedUntil: true,
                    boostTier: true,
                    boostSource: true,
                    deliveries: {
                        select: {
                            guildId: true,
                            channelId: true,
                            messageId: true,
                        },
                        take: 4,
                    },
                },
                orderBy:
                    options.sort === "newest"
                        ? [{ createdAt: "desc" }, { post_id: "desc" }]
                        : [
                              { boostedUntil: "desc" },
                              { createdAt: "desc" },
                              { post_id: "desc" },
                          ],
                skip,
                take: pageSize,
            }),
        ]);
        const pageCount = Math.max(1, Math.ceil(total / pageSize));
        const lightweightAuthorIds = records.map((post) => post.author_id);
        const [
            authorDirectory,
            orgDirectory,
            premiumProfiles,
            verificationByPost,
            flaggedUserIds,
        ] = await Promise.all([
            fetchAuthorDirectoryLite(lightweightAuthorIds),
            fetchOrgDirectory(
                (records as unknown as MarketplacePostRecord[]).map(
                    (post) => post.post_org_id,
                ),
            ),
            fetchActivePremiumProfiles(lightweightAuthorIds),
            resolveHireVerification(
                records as unknown as MarketplacePostRecord[],
            ),
            getFlaggedUserIds(),
        ]);
        const emptyGuildMap = new Map<string, string>();
        // Shelf cards do not render response-time trust details. Skipping the
        // middleman case/message scan is the main reason this path stays light.
        const emptyTrust = new Map<string, MarketplaceTrustSignals>();
        const posts = (records as unknown as MarketplacePostRecord[]).map(
            (post) =>
                buildMarketplacePostView(
                    {
                        ...post,
                        attachedPortfolio: null,
                    },
                    {
                        guildMap: emptyGuildMap,
                        flaggedUserIds,
                        premiumProfiles,
                        authorDirectory,
                        trustByAuthor: emptyTrust,
                        bookmarkedPostIds,
                        verificationByPost,
                        publicPortfolios: new Map(),
                        orgDirectory,
                    },
                ),
        );
        if (process.env.NODE_ENV !== "production") {
            console.info(
                `Marketplace lightweight card query loaded ${posts.length}/${total} listings in ${Date.now() - startedAt}ms.`,
            );
        }
        return {
            posts,
            page,
            pageSize,
            total,
            pageCount,
            hasNext: page < pageCount,
            hasPrevious: page > 1,
        };
    }
    const guildsPromise = getAllGuilds();
    const flaggedUserIdsPromise = getFlaggedUserIds();

    let total = 0;
    let pageCount = 1;
    let hasNext = false;
    let hasPrevious = page > 1;
    let records: MarketplacePostRecord[] = [];

    const premiumProfiles = await fetchActivePremiumProfiles();

    const premiumAuthorIds = Array.from(premiumProfiles.keys());
    const premiumWhere =
        premiumAuthorIds.length > 0
            ? { ...where, author_id: { in: premiumAuthorIds } }
            : null;
    const regularWhere =
        premiumAuthorIds.length > 0
            ? { ...where, NOT: { author_id: { in: premiumAuthorIds } } }
            : where;

    const includeFields = {
        deliveries: true,
        attachedPortfolio: {
            select: {
                id: true,
                slug: true,
                title: true,
                tagline: true,
                availability: true,
                rateCard: true,
                thumbnailUrl: true,
            },
        },
    };

    const orderBy = [
        { createdAt: "desc" as const },
        { post_id: "desc" as const },
    ];

    if (requiresInMemoryPagination) {
        records = (await Prisma.marketplacePost.findMany({
            where,
            include: includeFields,
            orderBy,
        })) as MarketplacePostRecord[];
    } else if (options.sort === "newest") {
        // Newest is fully expressible by the database. The previous path read
        // and enriched every approved listing before slicing one page.
        [total, records] = await Promise.all([
            Prisma.marketplacePost.count({ where }),
            Prisma.marketplacePost.findMany({
                where,
                include: includeFields,
                orderBy,
                skip,
                take: pageSize,
            }) as Promise<MarketplacePostRecord[]>,
        ]);
        pageCount = Math.max(1, Math.ceil(total / pageSize));
        hasNext = page < pageCount;
        hasPrevious = page > 1;
    } else {
        const [premiumCount, regularCount] = await Promise.all([
            premiumWhere
                ? Prisma.marketplacePost.count({ where: premiumWhere })
                : 0,
            Prisma.marketplacePost.count({ where: regularWhere }),
        ]);

        total = premiumCount + regularCount;
        pageCount = Math.max(1, Math.ceil(total / pageSize));
        hasNext = page < pageCount;
        hasPrevious = page > 1;

        const start = skip;
        let premiumRecords: MarketplacePostRecord[] = [];
        let regularRecords: MarketplacePostRecord[] = [];

        if (premiumWhere && start < premiumCount) {
            const premiumTake = Math.min(pageSize, premiumCount - start);
            premiumRecords = (await Prisma.marketplacePost.findMany({
                where: premiumWhere,
                include: includeFields,
                orderBy,
                skip: start,
                take: premiumTake,
            })) as MarketplacePostRecord[];

            if (premiumTake < pageSize) {
                regularRecords = (await Prisma.marketplacePost.findMany({
                    where: regularWhere,
                    include: includeFields,
                    orderBy,
                    skip: 0,
                    take: pageSize - premiumTake,
                })) as MarketplacePostRecord[];
            }
        } else {
            const regularSkip = premiumWhere ? start - premiumCount : start;
            regularRecords = (await Prisma.marketplacePost.findMany({
                where: regularWhere,
                include: includeFields,
                orderBy,
                skip: Math.max(0, regularSkip),
                take: pageSize,
            })) as MarketplacePostRecord[];
        }

        records = [...premiumRecords, ...regularRecords];
    }

    const [guilds, flaggedUserIds] = await Promise.all([
        guildsPromise,
        flaggedUserIdsPromise,
    ]);

    const guildMap = new Map(guilds.map((guild) => [guild.id, guild.name]));

    const authorIds = Array.from(
        new Set(records.map((post) => post.author_id)),
    );
    const [
        authorDirectory,
        verificationByPost,
        signalStateByPost,
        publicPortfolios,
        orgDirectory,
        trustByAuthor,
    ] = await Promise.all([
        fetchAuthorDirectory(authorIds),
        resolveHireVerification(records as MarketplacePostRecord[]),
        fetchMarketplaceSignalStateMap(records.map((post) => post.post_id)),
        fetchPublicPortfolioReferences(authorIds),
        fetchOrgDirectory(
            (records as MarketplacePostRecord[]).map(
                (post) => post.post_org_id,
            ),
        ),
        fetchMarketplaceTrustSignals(authorIds),
    ]);

    let posts: MarketplacePostView[] = records.map((post) => {
        const signalState = signalStateByPost.get(post.post_id);
        return buildMarketplacePostView(
            {
                ...(post as MarketplacePostRecord),
                ...(signalState
                    ? {
                          viewCount: signalState.viewCount,
                          saveCount: signalState.saveCount,
                          responseCount: signalState.responseCount,
                          dealCount: signalState.dealCount,
                          lastActivityAt: signalState.lastActivityAt,
                          boostedUntil: signalState.boostedUntil,
                          boostTier: signalState.boostTier,
                          boostSource: signalState.boostSource,
                      }
                    : {}),
            } as MarketplacePostRecord,
            {
                guildMap,
                flaggedUserIds,
                premiumProfiles,
                authorDirectory,
                trustByAuthor,
                bookmarkedPostIds,
                verificationByPost,
                publicPortfolios,
                orgDirectory,
            },
        );
    });

    const resolvedPriceCurrency =
        options.priceCurrency ??
        (Number.isFinite(options.priceMin) ||
        Number.isFinite(options.priceMax) ||
        options.sort === "price-low" ||
        options.sort === "price-high"
            ? "usd"
            : undefined);
    const getPostPrice = (post: MarketplacePostView) =>
        resolvedPriceCurrency
            ? parseComparablePaymentValue(post.payment[resolvedPriceCurrency])
            : null;

    if (resolvedPriceCurrency) {
        posts = posts.filter((post) => {
            const price = getPostPrice(post);
            if (price === null) return false;
            if (
                Number.isFinite(options.priceMin) &&
                price < Number(options.priceMin)
            ) {
                return false;
            }
            if (
                Number.isFinite(options.priceMax) &&
                price > Number(options.priceMax)
            ) {
                return false;
            }
            return true;
        });
    }

    if (
        options.verification === "verified" ||
        options.verification === "unverified"
    ) {
        posts = posts.filter(
            (post) => post.verification === options.verification,
        );
    }

    const sortByRelevance = (
        a: MarketplacePostView,
        b: MarketplacePostView,
    ) => {
        const boostDiff =
            Number(Boolean(b.boost?.active)) - Number(Boolean(a.boost?.active));
        if (boostDiff !== 0) return boostDiff;
        const rank = (post: MarketplacePostView) => {
            if (post.category === "for-hire") {
                return post.verification === "verified" ? 0 : 1;
            }
            return 2;
        };
        const rankDiff = rank(a) - rank(b);
        if (rankDiff !== 0) return rankDiff;
        const premiumDiff =
            Number(Boolean(b.premium?.active)) -
            Number(Boolean(a.premium?.active));
        if (premiumDiff !== 0) return premiumDiff;
        const signalScore = (post: MarketplacePostView) =>
            (post.signals.responses ?? 0) * 6 +
            (post.signals.deals ?? 0) * 10 +
            (post.signals.saves ?? 0) * 3 +
            Math.min(post.signals.views ?? 0, 50);
        const signalDiff = signalScore(b) - signalScore(a);
        if (signalDiff !== 0) return signalDiff;
        const aActivity = a.signals.lastActivityAt
            ? new Date(a.signals.lastActivityAt).getTime()
            : 0;
        const bActivity = b.signals.lastActivityAt
            ? new Date(b.signals.lastActivityAt).getTime()
            : 0;
        if (bActivity !== aActivity) return bActivity - aActivity;
        const aTime = a.createdAt ? a.createdAt.getTime() : 0;
        const bTime = b.createdAt ? b.createdAt.getTime() : 0;
        return bTime - aTime;
    };

    posts = posts.sort((a, b) => {
        if (options.sort === "newest") {
            const aTime = a.createdAt ? a.createdAt.getTime() : 0;
            const bTime = b.createdAt ? b.createdAt.getTime() : 0;
            return bTime - aTime;
        }
        if (options.sort === "price-low" || options.sort === "price-high") {
            const aPrice = getPostPrice(a) ?? Number.POSITIVE_INFINITY;
            const bPrice = getPostPrice(b) ?? Number.POSITIVE_INFINITY;
            const priceDiff = aPrice - bPrice;
            if (priceDiff !== 0) {
                return options.sort === "price-low" ? priceDiff : -priceDiff;
            }
        }
        return sortByRelevance(a, b);
    });

    if (requiresInMemoryPagination) {
        total = posts.length;
        pageCount = Math.max(1, Math.ceil(total / pageSize));
        hasNext = page < pageCount;
        hasPrevious = page > 1;
        posts = posts.slice(skip, skip + pageSize);
    }

    return {
        posts,
        page,
        pageSize,
        total,
        pageCount,
        hasNext,
        hasPrevious,
    };
};

export const queryMarketplacePosts = async (
    options: MarketplaceQueryOptions,
    bookmarkedPostIds?: Set<string>,
): Promise<MarketplaceQueryResult> => {
    pruneMarketplaceQueryCache();
    const cacheKey = buildMarketplaceQueryCacheKey(options, bookmarkedPostIds);
    const cached = marketplaceQueryCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.value;
    }

    const inFlight = marketplaceQueryInFlight.get(cacheKey);
    if (inFlight) {
        return inFlight;
    }

    const request = queryMarketplacePostsUncached(options, bookmarkedPostIds)
        .then((value) => {
            marketplaceQueryCache.set(cacheKey, {
                value,
                expiresAt:
                    Date.now() +
                    (options.lightweight
                        ? MARKETPLACE_LIGHTWEIGHT_QUERY_CACHE_TTL_MS
                        : MARKETPLACE_QUERY_CACHE_TTL_MS),
            });
            pruneMarketplaceQueryCache();
            return value;
        })
        .finally(() => {
            marketplaceQueryInFlight.delete(cacheKey);
        });
    marketplaceQueryInFlight.set(cacheKey, request);
    return request;
};

/**
 * Hydrate an explicit id set in ONE pass. The bookmark page previously fanned
 * out up to 25 parallel fetchMarketplacePostById calls, each independently
 * running getAllGuilds + fetchActivePremiumProfiles + the trust scan.
 *
 * Guild visibility still applies, buildWhereClause runs
 * appendVisibleGuildFieldFilters on every path, so this cannot be used to read
 * past the viewer's scope.
 */
export const fetchMarketplacePostsByIds = async (
    postIds: string[],
    opts?: { statuses?: string[] },
): Promise<MarketplacePostView[]> => {
    const ids = Array.from(new Set(postIds.filter(Boolean)));
    if (!ids.length) return [];
    const result = await queryMarketplacePosts({
        postIds: ids,
        statuses: opts?.statuses,
        // Engine clamps pageSize to 50; the shortlist caps at 25 ids.
        pageSize: 50,
        sort: "newest",
    });
    return result.posts;
};

export const fetchMarketplacePostById = async (
    postId: string,
    bookmarkedPostIds?: Set<string>,
): Promise<MarketplacePostView | null> => {
    await backfillMarketplaceCreatedAt();

    const hiddenGuildIds = getHiddenGuildIds();
    const where = appendVisibleGuildFieldFilters(
        {
            post_id: postId,
            post_status: "Approved",
        },
        ["guildId", "sourceGuildId"],
    ) as Record<string, unknown>;
    if (hiddenGuildIds.length) {
        const existingAnd = Array.isArray(where.AND)
            ? (where.AND as Record<string, unknown>[])
            : where.AND
              ? [where.AND as Record<string, unknown>]
              : [];
        where.AND = [
            ...existingAnd,
            {
                deliveries: {
                    none: {
                        guildId: { in: hiddenGuildIds },
                    },
                },
            },
        ];
    }

    const post = await Prisma.marketplacePost.findFirst({
        where: where as any,
        include: {
            deliveries: true,
            attachedPortfolio: {
                select: {
                    id: true,
                    slug: true,
                    title: true,
                    tagline: true,
                    availability: true,
                    rateCard: true,
                    thumbnailUrl: true,
                },
            },
        },
    });

    if (!post) {
        return null;
    }

    const [
        guilds,
        flaggedUserIds,
        premiumProfiles,
        authorDirectory,
        publicPortfolios,
        trustByAuthor,
    ] = await Promise.all([
        getAllGuilds(),
        getFlaggedUserIds(),
        fetchActivePremiumProfiles([post.author_id]),
        fetchAuthorDirectory([post.author_id]),
        fetchPublicPortfolioReferences([post.author_id]),
        fetchMarketplaceTrustSignals([post.author_id]),
    ]);

    const guildMap = new Map(guilds.map((guild) => [guild.id, guild.name]));

    const verificationByPost = await resolveHireVerification([
        post as MarketplacePostRecord,
    ]);
    const signalStateByPost = await fetchMarketplaceSignalStateMap([
        post.post_id,
    ]);
    const signalState = signalStateByPost.get(post.post_id);
    const orgDirectory = await fetchOrgDirectory([
        (post as MarketplacePostRecord).post_org_id,
    ]);

    return buildMarketplacePostView(
        {
            ...(post as MarketplacePostRecord),
            ...(signalState
                ? {
                      viewCount: signalState.viewCount,
                      saveCount: signalState.saveCount,
                      responseCount: signalState.responseCount,
                      dealCount: signalState.dealCount,
                      lastActivityAt: signalState.lastActivityAt,
                      boostedUntil: signalState.boostedUntil,
                      boostTier: signalState.boostTier,
                      boostSource: signalState.boostSource,
                  }
                : {}),
        } as MarketplacePostRecord,
        {
            guildMap,
            flaggedUserIds,
            premiumProfiles,
            authorDirectory,
            trustByAuthor,
            bookmarkedPostIds,
            verificationByPost,
            publicPortfolios,
            orgDirectory,
        },
    );
};

const fetchMarketplaceFilterOptionsUncached =
    async (): Promise<MarketplaceFilters> => {
        const hiddenGuildIds = getHiddenGuildIds();
        const postsWhere = appendVisibleGuildFieldFilters(
            {
                post_status: "Approved",
            },
            ["guildId", "sourceGuildId"],
        ) as Record<string, unknown>;
        if (hiddenGuildIds.length) {
            const existingAnd = Array.isArray(postsWhere.AND)
                ? (postsWhere.AND as Record<string, unknown>[])
                : postsWhere.AND
                  ? [postsWhere.AND as Record<string, unknown>]
                  : [];
            postsWhere.AND = [
                ...existingAnd,
                {
                    deliveries: {
                        none: {
                            guildId: { in: hiddenGuildIds },
                        },
                    },
                },
            ];
        }

        const [deliveries, posts, guilds] = await Promise.all([
            Prisma.marketplacePostDelivery.findMany({
                where: hiddenGuildIds.length
                    ? {
                          guildId: {
                              notIn: hiddenGuildIds,
                          },
                      }
                    : undefined,
                select: { guildId: true },
                distinct: ["guildId"],
            }),
            Prisma.marketplacePost.findMany({
                where: postsWhere as any,
                select: {
                    post_role: true,
                    post_category: true,
                    origin: true,
                    guildId: true,
                    sourceGuildId: true,
                },
            }),
            getAllGuilds(),
        ]);

        const guildMap = new Map(guilds.map((guild) => [guild.id, guild.name]));

        const destinationSet = new Set<string>();
        deliveries.forEach((delivery) => {
            if (isHiddenGuildId(delivery.guildId)) return;
            if (delivery.guildId) destinationSet.add(delivery.guildId);
        });
        posts.forEach((post) => {
            if (isHiddenGuildId(post.guildId)) return;
            if (isHiddenGuildId(post.sourceGuildId)) return;
            if (post.guildId) destinationSet.add(post.guildId);
            if (post.sourceGuildId) destinationSet.add(post.sourceGuildId);
        });

        const destinations = Array.from(destinationSet)
            .map((guildId) => ({
                id: guildId,
                name: guildMap.get(guildId) ?? guildId,
            }))
            .sort((a, b) => a.name.localeCompare(b.name));

        const roleKeySet = new Set<string>();
        posts.forEach((post) => {
            if (!post.post_role) return;
            const normalized = resolveSkillRoleKey(post.post_role);
            roleKeySet.add(normalized);
        });
        const allSkillDefinitions = listSkillRoles();
        allSkillDefinitions.forEach((definition) =>
            roleKeySet.add(definition.key),
        );
        const roles = Array.from(roleKeySet).sort((a, b) => a.localeCompare(b));
        const roleLabels = roles.reduce<Record<string, string>>((acc, key) => {
            acc[key] = getSkillRoleLabel(key);
            return acc;
        }, {});

        const categories = Array.from(
            new Set(
                posts
                    .map((post) => post.post_category?.toLowerCase())
                    .filter(
                        (value): value is string =>
                            Boolean(value) && value !== "assets",
                    ),
            ),
        ).sort((a, b) => a.localeCompare(b));

        const origins = Array.from(
            new Set(
                posts
                    .map((post) => post.origin ?? "Discord")
                    .filter((value): value is string => Boolean(value)),
            ),
        ).sort((a, b) => a.localeCompare(b));

        return {
            destinations,
            roles,
            roleLabels,
            categories,
            origins,
        };
    };

export const fetchMarketplaceFilterOptions =
    async (): Promise<MarketplaceFilters> => {
        if (
            marketplaceFilterCache &&
            marketplaceFilterCache.expiresAt > Date.now()
        ) {
            return marketplaceFilterCache.value;
        }
        if (marketplaceFilterInFlight) {
            return marketplaceFilterInFlight;
        }

        marketplaceFilterInFlight = fetchMarketplaceFilterOptionsUncached()
            .then((value) => {
                marketplaceFilterCache = {
                    value,
                    expiresAt: Date.now() + MARKETPLACE_FILTER_CACHE_TTL_MS,
                };
                return value;
            })
            .finally(() => {
                marketplaceFilterInFlight = null;
            });
        return marketplaceFilterInFlight;
    };

export type MarketplaceCreateInput = {
    postId?: string | null;
    authorId: string;
    title: string;
    description: string;
    category: string;
    role?: string;
    audience?: string | null;
    orgId?: string | null;
    paymentMethod?: string | null;
    paymentUsd?: string | null;
    paymentRobux?: string | null;
    paymentPercentage?: string | null;
    sourceGuildId?: string | null;
    decorationId?: string | null;
    portfolioUrl?: string | null;
    thumbnailUrl?: string | null;
    premiumColor?: string | null;
    premiumActive?: boolean;
};

export const createMarketplacePostFromWeb = async ({
    postId,
    authorId,
    title,
    description,
    category,
    role = "",
    audience = "c2c",
    orgId = null,
    paymentMethod,
    paymentUsd,
    paymentRobux,
    paymentPercentage,
    sourceGuildId,
    decorationId,
    portfolioUrl,
    thumbnailUrl,
    premiumColor,
    premiumActive = false,
}: MarketplaceCreateInput) => {
    const resolvedPostId =
        typeof postId === "string" && postId.trim().length
            ? postId.trim()
            : generateId();
    const normalizedSourceGuildId =
        typeof sourceGuildId === "string" && sourceGuildId.trim().length
            ? sourceGuildId.trim()
            : null;
    const normalizedPortfolioUrl = normalizeUrl(portfolioUrl);
    const normalizedThumbnailUrl = normalizeUrl(thumbnailUrl);
    if (normalizedSourceGuildId && isHiddenGuildId(normalizedSourceGuildId)) {
        throw new Error(
            "Selected guild is not available for marketplace publishing.",
        );
    }
    const preferredReviewGuildId: string | null =
        normalizedSourceGuildId ??
        Configuration.discordApp.servers.main ??
        null;
    let reviewGuildId: string | null = preferredReviewGuildId;
    if (reviewGuildId && isHiddenGuildId(reviewGuildId)) {
        reviewGuildId = null;
    }
    if (reviewGuildId && !container.client.guilds.cache.has(reviewGuildId)) {
        const fallbackGuildId =
            Configuration.discordApp.servers.main &&
            !isHiddenGuildId(Configuration.discordApp.servers.main)
                ? Configuration.discordApp.servers.main
                : null;
        reviewGuildId =
            fallbackGuildId &&
            container.client.guilds.cache.has(fallbackGuildId)
                ? fallbackGuildId
                : null;
    }

    const attachedPortfolio = await Prisma.portfolio.findFirst({
        where: {
            discordId: authorId,
            autoAttach: true,
            status: "Approved",
            isPublic: true,
        },
        select: {
            id: true,
            slug: true,
            title: true,
            tagline: true,
        },
    });

    const normalizedCategory = category.trim().toLowerCase();
    if (!MARKETPLACE_CATEGORY_PRESETS[normalizedCategory]) {
        throw new Error("Unsupported marketplace category.");
    }
    const resolvedRoleKey = role ? resolveSkillRoleKey(role.trim()) : "";
    if (!resolvedRoleKey) {
        const message =
            normalizedCategory === "hiring"
                ? "Select the skill role you are hiring for."
                : "Select a skill role before publishing this listing.";
        throw new Error(message);
    }

    const allowedRoles = MARKETPLACE_CATEGORY_PRESETS[normalizedCategory] ?? [];
    if (allowedRoles.length && !allowedRoles.includes(resolvedRoleKey)) {
        throw new Error("Selected skill role is not valid for this category.");
    }

    // For-hire listings are open to all; verification is displayed post-publish.

    const decorationConfig = decorationId
        ? getDecorationConfig(decorationId)
        : null;
    const sanitizeColor = (value: string | null | undefined) => {
        if (!value) return null;
        const trimmed = value.trim();
        const hex = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)
            ? trimmed
            : null;
        return hex;
    };
    const resolvedPremiumColor = premiumActive
        ? sanitizeColor(premiumColor)
        : null;

    // Audience segment + org attribution. Business segments (b2c/b2b) must carry
    // an organization; c2c is always individual (org attribution stripped).
    const normalizedAudience = normalizeAudience(audience) ?? "c2c";
    const normalizedOrgId =
        normalizedAudience === "c2c"
            ? null
            : typeof orgId === "string" && orgId.length
              ? orgId
              : null;
    if (normalizedAudience !== "c2c" && !normalizedOrgId) {
        throw new Error(
            "Talent and Studios listings must be posted as an organization.",
        );
    }

    const basePayload = {
        post_status: "Pending",
        post_title: title?.trim() || "Untitled",
        post_description: description?.trim() || null,
        post_thumbnail: normalizedThumbnailUrl,
        portfolioUrl: normalizedPortfolioUrl,
        post_category: normalizedCategory,
        post_role: resolvedRoleKey || null,
        post_audience: normalizedAudience,
        post_org_id: normalizedOrgId,
        payment_method: paymentMethod?.trim() || null,
        payment_usd: paymentUsd?.trim() || null,
        payment_robux: paymentRobux?.trim() || null,
        payment_percentage: paymentPercentage?.trim() || null,
        author_id: authorId,
        origin: "Web",
        guildId: reviewGuildId,
        sourceGuildId: normalizedSourceGuildId ?? reviewGuildId,
        attachedPortfolioId: normalizedPortfolioUrl
            ? null
            : (attachedPortfolio?.id ?? null),
        decorationId: decorationConfig ? decorationId : null,
        premium_colour: resolvedPremiumColor,
        reviewFeedback: null,
        reviewedAt: null,
        revisionReminderSentAt: null,
        reject_reason: null,
        reviewer_id: null,
        post_message_id: null,
        post_message_url: null,
        crossposted: false,
    } as const;

    const existingEditablePost = await Prisma.marketplacePost.findFirst({
        where: {
            post_id: resolvedPostId,
            author_id: authorId,
            post_status: {
                in: [...WEB_EDITABLE_MARKETPLACE_POST_STATUSES],
            },
        },
        select: {
            post_id: true,
            post_status: true,
            reviewFeedback: true,
            reviewedAt: true,
            revisionReminderSentAt: true,
            reject_reason: true,
            reviewer_id: true,
            post_message_id: true,
            post_message_url: true,
            crossposted: true,
            post_category: true,
            post_role: true,
            sourceGuildId: true,
            guildId: true,
            post_title: true,
            post_description: true,
            post_thumbnail: true,
            portfolioUrl: true,
            payment_method: true,
            payment_usd: true,
            payment_robux: true,
            payment_percentage: true,
            origin: true,
            attachedPortfolioId: true,
            decorationId: true,
            premium_colour: true,
        },
    });

    const createdNewPost = !existingEditablePost;

    if (existingEditablePost) {
        await Prisma.marketplacePost.update({
            where: { post_id: existingEditablePost.post_id },
            data: basePayload,
        });
    } else {
        await Prisma.marketplacePost.create({
            data: {
                post_id: resolvedPostId,
                createdAt: new Date(),
                ...basePayload,
            },
        });
    }
    clearMarketplaceReadCaches();

    const fetchPost = await FetchPost(resolvedPostId);
    if (!fetchPost) {
        throw new Error("Failed to load marketplace post after creation.");
    }

    let approvedEditUnpublished = false;
    try {
        // Route the review card to the central staff server (with a per-guild
        // fallback handled inside the helper). Web submissions used to fan the
        // card out to every guild's review channel, that fragmentation is
        // exactly what this replaces.
        const reviewResult = await postMarketplaceReviewPreview({
            postId: resolvedPostId,
            authorId,
            sourceGuildId: reviewGuildId,
            source: "web",
        });

        if (!reviewResult.delivered) {
            throw new Error(
                "Marketplace review could not be routed to staff. Register a staff server (/staffserver register) or configure a review channel.",
            );
        }

        await recordMarketplaceHistory(
            authorId,
            resolvedPostId,
            existingEditablePost?.post_status === "Approved"
                ? "edited_resubmitted"
                : "submitted",
            {
                origin: "Web",
                reviewGuildId,
                reviewDestination: reviewResult.destination,
                reviewChannelId: reviewResult.channelId,
                previousStatus: existingEditablePost?.post_status ?? null,
            },
        );

        if (existingEditablePost?.post_status === "Approved") {
            approvedEditUnpublished = true;
            await unpublishMarketplacePostNetwork(existingEditablePost);
        }

        return {
            postId: resolvedPostId,
            reviewGuildId,
            reviewChannelId: reviewResult.channelId,
            attachedPortfolio,
        };
    } catch (error) {
        if (createdNewPost) {
            await Prisma.marketplacePost
                .delete({ where: { post_id: resolvedPostId } })
                .catch(() => null);
        } else if (existingEditablePost && !approvedEditUnpublished) {
            await Prisma.marketplacePost
                .update({
                    where: { post_id: resolvedPostId },
                    data: {
                        post_status: existingEditablePost.post_status,
                        reviewFeedback: existingEditablePost.reviewFeedback,
                        reviewedAt: existingEditablePost.reviewedAt,
                        revisionReminderSentAt:
                            existingEditablePost.revisionReminderSentAt,
                        reject_reason: existingEditablePost.reject_reason,
                        reviewer_id: existingEditablePost.reviewer_id,
                        post_message_id: existingEditablePost.post_message_id,
                        post_message_url: existingEditablePost.post_message_url,
                        crossposted: existingEditablePost.crossposted,
                        post_title: existingEditablePost.post_title,
                        post_description: existingEditablePost.post_description,
                        post_thumbnail: existingEditablePost.post_thumbnail,
                        portfolioUrl: existingEditablePost.portfolioUrl,
                        post_category: existingEditablePost.post_category,
                        post_role: existingEditablePost.post_role,
                        payment_method: existingEditablePost.payment_method,
                        payment_usd: existingEditablePost.payment_usd,
                        payment_robux: existingEditablePost.payment_robux,
                        payment_percentage:
                            existingEditablePost.payment_percentage,
                        origin: existingEditablePost.origin,
                        guildId: existingEditablePost.guildId,
                        sourceGuildId: existingEditablePost.sourceGuildId,
                        attachedPortfolioId:
                            existingEditablePost.attachedPortfolioId,
                        decorationId: existingEditablePost.decorationId,
                        premium_colour: existingEditablePost.premium_colour,
                    },
                })
                .catch(() => null);
        }
        throw error;
    }
};
