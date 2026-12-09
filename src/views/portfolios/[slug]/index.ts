import { getSkillRoleKeyLabel } from "@/services/SkillRoleService";
import { createCsrfToken } from "@/services/AuthService/csrf";
import { queryMarketplacePosts } from "@/services/MarketplaceService/web";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import { sanitizeUserText } from "@/utils/textFilter";
import { Prisma } from "@utils/prisma";
import type { PortfolioViewData } from "@contracts/portfolios";
import { absoluteUrl } from "../../_context";
import type { ViewContext, ViewLoader } from "../../_types";
import { buildListingPath } from "../../marketplace/listing/[slug]";

export async function readPortfolioAccess(ctx: ViewContext) {
    const slug = ctx.params.slug;
    if (!slug) return null;

    const portfolio = await Prisma.portfolio.findUnique({
        where: { slug },
        include: {
            media: { orderBy: { order: "asc" } },
            links: { orderBy: { order: "asc" } },
            _count: { select: { likes: true, reports: true } },
        },
    });
    if (!portfolio) return null;
    const previewToken =
        typeof ctx.query.preview === "string" ? ctx.query.preview : undefined;
    const isOwner = ctx.session?.user.id === portfolio.discordId;
    const isStaff = Boolean(ctx.session?.staffGuilds?.length);
    const canPreview = Boolean(
        previewToken && previewToken === portfolio.shareCode,
    );
    if (!portfolio.isPublic && !isOwner && !canPreview && !isStaff) return null;
    return { portfolio, previewToken, isOwner, isStaff, canPreview };
}

const safeText = (text: string | null | undefined) =>
    text ? sanitizeUserText(text) : null;
const assetUrl = (url: string | null) =>
    url?.startsWith("/api/media/") ? signMediaPath(url) : url;

export const load: ViewLoader<PortfolioViewData> = async (ctx) => {
    const access = await readPortfolioAccess(ctx);
    if (!access)
        return {
            kind: "error",
            status: 404,
            code: "portfolio_not_found",
            message: "This portfolio is unavailable.",
        };
    const { portfolio, isOwner } = access;
    const { session } = ctx;
    const [likeRecord, hireListings] = await Promise.all([
        readPortfolioLike(portfolio.id, session?.user.id),
        portfolio.isPublic
            ? queryMarketplacePosts({
                  authorId: portfolio.discordId,
                  category: "for-hire",
                  pageSize: 8,
              })
            : null,
    ]);
    const title = safeText(portfolio.title) || "Untitled portfolio";
    const tagline = safeText(portfolio.tagline);
    const layout = portfolio.customLayout as {
        mode?: string;
        nodes?: unknown[];
        allowCvExport?: boolean;
    } | null;
    return {
        kind: "view",
        cacheControl: portfolio.isPublic ? "no-store" : "no-store, private",
        envelope: {
            shell: {
                title,
                description: tagline ?? undefined,
                navActive: "/portfolios",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: {
                    url: absoluteUrl(
                        ctx,
                        `/portfolios/${encodeURIComponent(portfolio.slug)}`,
                    ),
                    robots: portfolio.isPublic
                        ? "index, follow"
                        : "noindex, nofollow",
                },
            },
            data: {
                id: portfolio.id,
                slug: portfolio.slug,
                title,
                tagline,
                about: safeText(portfolio.bio),
                availability: safeText(portfolio.availability),
                rateCard: safeText(portfolio.rateCard),
                focusAreas: (portfolio.focusAreas ?? []).map(sanitizeUserText),
                primaryTools: (portfolio.primaryTools ?? []).map(
                    sanitizeUserText,
                ),
                thumbnailUrl: assetUrl(portfolio.thumbnailUrl),
                highlightVideoUrl: assetUrl(portfolio.highlightVideoUrl),
                media: (portfolio.media ?? []).map((item) => ({
                    id: item.id,
                    kind: item.mediaType,
                    url: assetUrl(item.url) ?? item.url,
                    caption: safeText(item.caption),
                })),
                links: (portfolio.links ?? []).map(({ label, url }) => ({
                    label: sanitizeUserText(label),
                    url,
                })),
                listings: (hireListings?.posts ?? [])
                    .filter((post) => !post.flagged)
                    .map((post) => ({
                        id: post.id,
                        title: post.title,
                        href: buildListingPath(post),
                    })),
                isOwner,
                isPublic: portfolio.isPublic,
                hasCustomLayout:
                    layout?.mode === "custom" && Boolean(layout.nodes?.length),
                allowCvExport: layout?.allowCvExport !== false,
                likes: portfolio._count?.likes ?? 0,
                liked: Boolean(likeRecord),
                csrfToken: session ? createCsrfToken(session.id) : undefined,
            },
        },
    };
};

export const readPortfolioLike = (id: string, userId: string | undefined) =>
    userId
        ? Prisma.portfolioLike.findUnique({
              where: { portfolioId_userId: { portfolioId: id, userId } },
              select: { id: true },
          })
        : Promise.resolve(null);

export async function readPortfolioLegacyIdentity(portfolio: {
    discordId: string;
}) {
    const ownerProfile = await Prisma.userProfile.findUnique({
        where: { discordId: portfolio.discordId },
        select: {
            premiumAccess: true,
            premiumExpiresAt: true,
            premiumTier: true,
        },
    });
    return ownerProfile;
}

export async function readPortfolioLegacyReputation(
    portfolio: { discordId: string },
    session: ViewContext["session"],
    isOwner: boolean,
) {
    const [
        developerRatingsRaw,
        eligibleRateCase,
        hireablePostsRaw,
        identitySnapshot,
    ] = await Promise.all([
        Prisma.middlemanCaseRating.findMany({
            where: {
                targetId: portfolio.discordId,
                case: {
                    status: "COMPLETED",
                    developerId: portfolio.discordId,
                },
            },
            select: {
                score: true,
                caseId: true,
                raterId: true,
            },
        }),
        session && !isOwner
            ? Prisma.middlemanCase.findFirst({
                  where: {
                      status: "COMPLETED",
                      developerId: portfolio.discordId,
                      OR: [
                          { requesterId: session.user.id },
                          { clientId: session.user.id },
                          { assignedMiddlemanId: session.user.id },
                      ],
                  },
                  orderBy: { updatedAt: "desc" },
                  select: { id: true },
              })
            : Promise.resolve(null),
        Prisma.marketplacePost.findMany({
            where: {
                author_id: portfolio.discordId,
                post_status: "Approved",
                post_category: "for-hire",
            },
            orderBy: [{ createdAt: "desc" }, { post_id: "desc" }],
            take: 6,
            select: {
                post_id: true,
                post_title: true,
                post_description: true,
                post_role: true,
                payment_method: true,
                payment_usd: true,
                payment_robux: true,
                payment_percentage: true,
                post_message_url: true,
                createdAt: true,
            },
        }),
        Prisma.userIdentitySnapshot
            .findFirst({
                where: { userId: portfolio.discordId },
                orderBy: { capturedAt: "desc" },
                select: { username: true, avatarUrl: true },
            })
            .catch(() => null),
    ]);

    const viewerMoonReview =
        eligibleRateCase && session
            ? await Prisma.middlemanCaseRating.findUnique({
                  where: {
                      caseId_raterId_targetId: {
                          caseId: eligibleRateCase.id,
                          raterId: session.user.id,
                          targetId: portfolio.discordId,
                      },
                  },
                  select: {
                      score: true,
                      feedback: true,
                  },
              })
            : null;
    const viewerPendingMoonReview =
        eligibleRateCase && session
            ? await Prisma.moonRatingReview.findUnique({
                  where: {
                      caseId_raterId_targetId: {
                          caseId: eligibleRateCase.id,
                          raterId: session.user.id,
                          targetId: portfolio.discordId,
                      },
                  },
                  select: {
                      score: true,
                      feedback: true,
                      interactions: true,
                      reasons: true,
                      evidenceUrl: true,
                      status: true,
                      createdAt: true,
                  },
              })
            : null;

    return {
        developerRatingsRaw,
        eligibleRateCase,
        hireablePostsRaw,
        identitySnapshot,
        viewerMoonReview,
        viewerPendingMoonReview,
    };
}

export async function readPortfolioSkillBadges(discordId: string) {
    const skills = await Prisma.skillApplication.findMany({
        where: { applicantId: discordId, status: "Approved" },
        take: 12,
        select: { guildId: true, skillKey: true },
    });
    return Promise.all(
        skills.map(async ({ guildId, skillKey }) => ({
            key: skillKey,
            label: await getSkillRoleKeyLabel(guildId, skillKey),
        })),
    );
}

export async function readPortfolioLegacyAssets(portfolio: {
    discordId: string;
}) {
    const [sellerLicense, assetListingsRaw, soldPurchasesRaw] =
        await Promise.all([
            Prisma.assetSellerLicense.findUnique({
                where: { sellerId: portfolio.discordId },
            }),
            Prisma.assetListing.findMany({
                where: { sellerId: portfolio.discordId, status: "APPROVED" },
                orderBy: { approvedAt: "desc" },
                include: { media: { orderBy: { order: "asc" } } },
            }),
            Prisma.assetPurchase.findMany({
                where: { sellerId: portfolio.discordId, status: "RELEASED" },
                orderBy: { createdAt: "desc" },
                include: {
                    listing: {
                        include: { media: { orderBy: { order: "asc" } } },
                    },
                },
            }),
        ]);
    return { sellerLicense, assetListingsRaw, soldPurchasesRaw };
}
