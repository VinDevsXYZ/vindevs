import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    buildPublicIdentityMap,
    redactMarketplacePostsForPublic,
    resolveMarketplaceViewer,
} from "@/services/AuthService/marketplaceAccess";
import { emitPublicBrowse } from "@/services/FunnelService";
import {
    fetchMarketplaceFilterOptions,
    fetchMarketplacePostById,
    queryMarketplacePosts,
    type MarketplaceQueryOptions,
} from "@/services/MarketplaceService/web";
import { getPremiumState } from "@/services/PremiumService";
import { Prisma } from "@utils/prisma";
import type { MarketplacePageData } from "@contracts/marketplace";
import { absoluteUrl } from "../_context";
import type { ViewContext, ViewLoader } from "../_types";
import { limitPublicMarketplaceReads } from "./_publicRead";
import { buildListingPath } from "./listing/[slug]";

const checkBrowseLimit = limitPublicMarketplaceReads(180);

export const recordMarketplaceBrowse = (
    ctx: ViewContext,
    viewer: Awaited<ReturnType<typeof resolveMarketplaceViewer>>,
) => {
    if (!viewer.isPublic) return null;
    const limited = checkBrowseLimit(ctx);
    if (limited) return limited;
    emitPublicBrowse({
        ...ctx.growth,
        userId: viewer.userId,
        path: ctx.originalUrl || "/marketplace",
        gate: "marketplace_interaction",
    });
    return null;
};

export const readMarketplaceFeed = (
    options: MarketplaceQueryOptions,
    bookmarkedIds?: Set<string>,
) =>
    Promise.all([
        fetchMarketplaceFilterOptions(),
        queryMarketplacePosts(options, bookmarkedIds),
    ]);

const fromList = <T extends string>(
    raw: string | undefined,
    values: readonly T[],
) => values.find((value) => value === raw);

const readBudget = (raw: string | undefined) => {
    if (!raw?.trim()) return undefined;
    const amount = Number(raw);
    return Number.isFinite(amount) && amount >= 0 ? amount : undefined;
};

export const load: ViewLoader<MarketplacePageData> = async (ctx) => {
    const { session, query } = ctx;
    const viewer = await resolveMarketplaceViewer(session);
    const limited = recordMarketplaceBrowse(ctx, viewer);
    if (limited) return limited;

    const text = (key: string) =>
        typeof query[key] === "string" ? query[key] : undefined;
    const spotlight = text("post")?.trim();
    if (spotlight) {
        const post = await fetchMarketplacePostById(spotlight);
        if (post)
            return {
                kind: "redirect",
                location:
                    buildListingPath(post) +
                    (text("apply") === "1" ? "#start" : ""),
            };
    }

    const canSave = Boolean(
        session &&
        viewer.canInteract &&
        (await getPremiumState(session.user.id).catch(() => null))?.active,
    );
    const bookmarks =
        canSave && session
            ? await Prisma.marketplaceBookmark.findMany({
                  where: { userId: session.user.id },
                  select: { postId: true },
              })
            : [];
    const sort = fromList(text("sort"), [
        "relevance",
        "newest",
        "price-low",
        "price-high",
    ] as const);
    const priceMin = readBudget(text("priceMin"));
    const priceMax = readBudget(text("priceMax"));
    const category = text("category");
    const listingIntent = fromList(category, ["hiring", "for-hire"] as const);
    const hasPriceFilter =
        priceMin !== undefined ||
        priceMax !== undefined ||
        sort === "price-low" ||
        sort === "price-high";
    const [filters, result] = await readMarketplaceFeed(
        {
            page: Math.max(1, Number.parseInt(text("page") ?? "", 10) || 1),
            pageSize: 12,
            role: text("role"),
            family: fromList(text("family"), [
                "engineering",
                "art",
                "design",
                "audio",
                "words",
                "growth",
            ] as const),
            category: listingIntent ? undefined : category,
            listingIntent,
            search: text("search")?.trim().slice(0, 120),
            origin: text("origin"),
            destination: viewer.isPublic ? undefined : text("destination"),
            authorId: viewer.isPublic
                ? undefined
                : text("authorId")?.trim().slice(0, 80),
            audience: fromList(text("audience"), [
                "c2c",
                "b2c",
                "b2b",
            ] as const),
            verification: fromList(text("verification"), [
                "verified",
                "unverified",
            ] as const),
            priceCurrency: hasPriceFilter
                ? (fromList(text("priceCurrency"), [
                      "usd",
                      "robux",
                      "percentage",
                  ] as const) ?? "usd")
                : undefined,
            priceMin,
            priceMax,
            sort,
        },
        canSave ? new Set(bookmarks.map(({ postId }) => postId)) : undefined,
    );

    const posts = viewer.isPublic
        ? redactMarketplacePostsForPublic(
              result.posts,
              await buildPublicIdentityMap(
                  result.posts.map((post) => post.author.id),
              ),
          )
        : result.posts;

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Marketplace",
                description: "Find Roblox developers, jobs, and assets.",
                navActive: "/marketplace",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: { url: absoluteUrl(ctx, "/marketplace") },
            },
            data: {
                listings: posts.map((post) => ({
                    id: post.id,
                    href: buildListingPath(post),
                    title: post.title,
                    summary: post.shortDescription,
                    role: post.roleLabel,
                    creator: post.author.tag,
                    category: post.category,
                    budget: post.paymentSummary,
                    verified: post.verification === "verified",
                    flagged: post.flagged,
                    thumbnailUrl: post.thumbnailUrl,
                    bookmarked: Boolean(post.bookmarked),
                })),
                total: result.total,
                page: result.page,
                hasNext: result.hasNext,
                hasPrevious: result.hasPrevious,
                filters: {
                    roles: filters.roles.map((value) => ({
                        value,
                        label: filters.roleLabels[value] ?? value,
                    })),
                    origins: filters.origins,
                    destinations: viewer.isPublic ? [] : filters.destinations,
                },
                canInteract: viewer.canInteract,
                canSave,
                canPost: viewer.canInteract,
                csrfToken:
                    session && viewer.canInteract
                        ? createCsrfToken(session.id)
                        : undefined,
            },
        },
    };
};
