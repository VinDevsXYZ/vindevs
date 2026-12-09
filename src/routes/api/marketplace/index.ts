import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    buildPublicIdentityMap,
    hasDiscordMarketplaceAccess,
    getMarketplaceDiscordLoginUrl,
    redactMarketplacePostsForPublic,
    resolveMarketplaceViewer,
} from "@/services/AuthService/marketplaceAccess";
import {
    createMarketplacePostFromWeb,
    fetchMarketplaceFilterOptions,
    queryMarketplacePosts,
    type MarketplaceQueryOptions,
} from "@/services/MarketplaceService/web";
import {
    hasOrgPermission,
    orgHasFeature,
    FEATURE_UPGRADE_COPY,
} from "@/services/OrganizationService";
import { fetchUserProfile } from "@/services/secondProfileService";
import { shouldBypassRobloxVerification } from "@/services/AuthService/localTestProfiles";
import { getDecorationConfig } from "@/services/ExperienceService";
import {
    getPremiumState,
} from "@/services/PremiumService";
import { Prisma } from "@utils/prisma";
import { resolveSubmissionMute } from "@/services/SubmissionMuteService";
import {
    sanitizeOptionalText,
    sanitizeUserText,
} from "@/utils/textFilter";
import { recordFirstMeaningfulAction } from "@/community/telemetry";

const parsePositiveInt = (value: unknown, fallback: number) => {
    if (typeof value !== "string") return fallback;
    const parsed = parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const parseOptionalNumber = (value: unknown) => {
    if (typeof value !== "string" || !value.trim()) return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
};

const normalizeUrl = (value: unknown) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
    return trimmed;
};

export async function GET(req: Request, res: Response) {
    try {
        const session = resolveSessionFromRequest(req);
        // Reads are public, but a viewer who cannot interact must never receive
        // another member's Discord identity. Same choke point as the SSR path
        // in src/routes/marketplace/index.ts. Resolved before the query options
        // because it also decides which FILTERS are available (see authorId).
        const viewer = await resolveMarketplaceViewer(session);

        const options: MarketplaceQueryOptions = {
            page: parsePositiveInt(req.query.page, 1),
            pageSize: parsePositiveInt(req.query.pageSize, 12),
            // Redacting the OUTPUT is not enough. Honouring a snowflake as an
            // INPUT filter is a de-anonymisation oracle: a public caller can
            // confirm "is this snowflake the author of anything?" and enumerate
            // that member's listings, reconstructing the mapping the redactor
            // severs. A public viewer is never handed an authorId.
            authorId:
                !viewer.isPublic && typeof req.query.authorId === "string"
                    ? req.query.authorId.trim().slice(0, 80)
                    : undefined,
            destination:
                typeof req.query.destination === "string"
                    ? req.query.destination
                    : undefined,
            role:
                typeof req.query.role === "string"
                    ? req.query.role
                    : undefined,
            family:
                typeof req.query.family === "string" &&
                ["engineering", "art", "design", "audio", "words", "growth"].includes(
                    req.query.family
                )
                    ? (req.query.family as MarketplaceQueryOptions["family"])
                    : undefined,
            origin:
                typeof req.query.origin === "string"
                    ? req.query.origin
                    : undefined,
            category:
                typeof req.query.category === "string"
                    ? req.query.category
                    : undefined,
            audience:
                typeof req.query.audience === "string" &&
                ["c2c", "b2c", "b2b"].includes(req.query.audience)
                    ? (req.query.audience as MarketplaceQueryOptions["audience"])
                    : undefined,
            verification:
                typeof req.query.verification === "string"
                    ? (req.query.verification === "verified" ||
                      req.query.verification === "unverified"
                          ? req.query.verification
                          : undefined)
                    : undefined,
            search:
                typeof req.query.search === "string"
                    ? req.query.search.trim().slice(0, 120)
                    : undefined,
            priceCurrency:
                typeof req.query.priceCurrency === "string" &&
                ["usd", "robux", "percentage"].includes(req.query.priceCurrency)
                    ? (req.query
                          .priceCurrency as MarketplaceQueryOptions["priceCurrency"])
                    : undefined,
            priceMin: parseOptionalNumber(req.query.priceMin),
            priceMax: parseOptionalNumber(req.query.priceMax),
            sort:
                typeof req.query.sort === "string" &&
                ["relevance", "newest", "price-low", "price-high"].includes(
                    req.query.sort
                )
                    ? (req.query.sort as MarketplaceQueryOptions["sort"])
                    : undefined,
            // Marketplace cards use verification, portfolio, audience, and
            // premium signals during live filtering. Keep the payload honest.
            lightweight: false,
        };

        const premiumState = session
            ? await getPremiumState(session.user.id).catch(() => ({
                  active: false,
                  expiresAt: null,
                  tier: "free",
              }))
            : { active: false, expiresAt: null, tier: "free" };
        const bookmarkIds =
            session && premiumState.active
                ? new Set(
                      (
                          await Prisma.marketplaceBookmark.findMany({
                              where: { userId: session.user.id },
                              select: { postId: true },
                          })
                      ).map((row) => row.postId)
                  )
                : undefined;

        const [rawResult, rawFilters] = await Promise.all([
            queryMarketplacePosts(options, bookmarkIds),
            fetchMarketplaceFilterOptions(),
        ]);

        // Both helpers return cached objects, so redaction copies rather than
        // mutates: a public request must not poison the cache for a signed-in
        // one. `filters.destinations` carries guild ids, which are an
        // identifier set of their own, so the list is blanked outright.
        const result = viewer.isPublic
            ? {
                  ...rawResult,
                  posts: redactMarketplacePostsForPublic(
                      rawResult.posts,
                      await buildPublicIdentityMap(
                          rawResult.posts.map((post) => post.author?.id),
                      ),
                  ),
              }
            : rawResult;
        const filters = viewer.isPublic
            ? { ...rawFilters, destinations: [] }
            : rawFilters;

        return res.json({
            success: true,
            result,
            filters,
            premium: premiumState,
            bookmarks: bookmarkIds ? Array.from(bookmarkIds) : [],
        });
    } catch (error) {
        console.error("Failed to fetch marketplace posts:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to fetch marketplace posts.",
        });
    }
}

export async function POST(req: Request, res: Response) {
    // Resolve the session WITHOUT forcing Discord. Community (c2c) posts still
    // require Discord access (checked below); business (b2c/b2b) posts are
    // authenticated + gated by VinAuth organization membership instead, that is
    // how businesses without Discord participate on the same platform.
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
            loginUrl: getMarketplaceDiscordLoginUrl(
                req.originalUrl || "/marketplace",
            ),
        });
    }

    const userProfile = await fetchUserProfile(session.user.id);
    if (!userProfile) {
        return res.status(500).json({
            success: false,
            error: "Unable to load your profile. Please try again.",
        });
    }
    const premiumState = await getPremiumState(session.user.id).catch(() => ({
        active: false,
        expiresAt: null,
        tier: "free",
    }));
    const muteStatus = resolveSubmissionMute(userProfile as any, "marketplace");
    if (muteStatus.active) {
        return res.status(403).json({
            success: false,
            error: `Marketplace publishing is muted until ${
                muteStatus.until?.toLocaleString() ?? "further notice"
            }. ${muteStatus.reason ? `Reason: ${muteStatus.reason}` : ""}`.trim(),
        });
    }
    // Business segments (b2c/b2b) are posted BY an organization (a VinAuth
    // business that may have no Roblox account). The org itself is the verified
    // actor, enforced by the org gate below, so the individual-creator Roblox
    // + terms gates apply only to Community (c2c) posts.
    const requestedAudience =
        typeof (req.body as { audience?: unknown })?.audience === "string" &&
        ["c2c", "b2c", "b2b"].includes(
            (req.body as { audience: string }).audience,
        )
            ? (req.body as { audience: string }).audience
            : "c2c";
    const isOrgSegment =
        requestedAudience === "b2c" || requestedAudience === "b2b";

    if (!isOrgSegment) {
        // Community listings require a Discord-linked account (trust/reviews).
        if (!(await hasDiscordMarketplaceAccess(session))) {
            return res.status(403).json({
                success: false,
                error: "Connect Discord before using the marketplace.",
                loginUrl: getMarketplaceDiscordLoginUrl(
                    req.originalUrl || "/marketplace",
                ),
            });
        }
        if (
            !userProfile.robloxId &&
            !shouldBypassRobloxVerification(session)
        ) {
            return res.status(403).json({
                success: false,
                error: "Verify your Roblox account before publishing marketplace listings.",
            });
        }

        const marketplaceTermsAcceptedAt =
            (userProfile as { marketplaceTermsAcceptedAt?: Date | null })
                .marketplaceTermsAcceptedAt ?? null;
        if (!marketplaceTermsAcceptedAt) {
            return res.status(403).json({
                success: false,
                error:
                    "Accept the VinDevs marketplace terms before publishing listings.",
            });
        }
    }

    const {
        postId,
        title,
        description,
        category,
        role,
        audience,
        paymentMethod,
        paymentUsd,
        paymentRobux,
        paymentPercentage,
        sourceGuildId,
        decorationId,
        portfolioUrl,
        imageUrl,
        premiumColor,
    } = req.body ?? {};

    const sanitizedTitle =
        typeof title === "string" ? sanitizeUserText(title) : "";
    const sanitizedDescription =
        typeof description === "string" ? sanitizeUserText(description) : "";
    const sanitizedPaymentMethod = sanitizeOptionalText(
        typeof paymentMethod === "string" ? paymentMethod : null
    );
    const sanitizedPaymentUsd = sanitizeOptionalText(
        typeof paymentUsd === "string" ? paymentUsd : null
    );
    const sanitizedPaymentRobux = sanitizeOptionalText(
        typeof paymentRobux === "string" ? paymentRobux : null
    );
    const sanitizedPaymentPercentage = sanitizeOptionalText(
        typeof paymentPercentage === "string" ? paymentPercentage : null
    );
    const sanitizedPortfolioUrl = normalizeUrl(portfolioUrl);
    const sanitizedImageUrl = normalizeUrl(imageUrl);

    if (
        typeof portfolioUrl === "string" &&
        portfolioUrl.trim().length &&
        !sanitizedPortfolioUrl
    ) {
        return res.status(400).json({
            success: false,
            error: "Portfolio link must be a valid http or https URL.",
        });
    }

    if (
        typeof imageUrl === "string" &&
        imageUrl.trim().length &&
        !sanitizedImageUrl
    ) {
        return res.status(400).json({
            success: false,
            error: "Image link must be a valid http or https URL.",
        });
    }

    const trimmedTitle = sanitizedTitle.trim();
    if (trimmedTitle.length < 6 || trimmedTitle.length > 50) {
        return res.status(400).json({
            success: false,
            error: "Title must be between 6 and 50 characters.",
        });
    }

    const trimmedDescription = sanitizedDescription.trim();
    if (trimmedDescription.length < 20 || trimmedDescription.length > 2048) {
        return res.status(400).json({
            success: false,
            error: "Description must be between 20 and 2048 characters.",
        });
    }

    if (typeof category !== "string" || !category.trim()) {
        return res.status(400).json({
            success: false,
            error: "Category is required.",
        });
    }
    const normalizedCategory = category.trim().toLowerCase();

    const normalizedRoleInput =
        typeof role === "string" ? role.trim() : "";
    if (!normalizedRoleInput) {
        return res.status(400).json({
            success: false,
            error:
                normalizedCategory === "hiring"
                    ? "Select the skill role you are hiring for."
                    : "Role is required.",
        });
    }

    if (!sanitizedPaymentMethod) {
        return res.status(400).json({
            success: false,
            error: "Payment method is required.",
        });
    }

    if (!sanitizedPaymentUsd && !sanitizedPaymentRobux && !sanitizedPaymentPercentage) {
        return res.status(400).json({
            success: false,
            error: "Provide at least one payment amount.",
        });
    }

    const ownedDecorations = Array.isArray(
        (userProfile as any).decorationInventory
    )
        ? (userProfile as any).decorationInventory
        : [];
    const defaultDecoration =
        typeof (userProfile as any).activeMarketplaceDecoration === "string"
            ? (userProfile as any).activeMarketplaceDecoration
            : null;
    let resolvedDecorationId =
        typeof decorationId === "string" && decorationId.trim().length
            ? decorationId.trim()
            : null;
    if (!resolvedDecorationId && defaultDecoration) {
        resolvedDecorationId = ownedDecorations.includes(defaultDecoration)
            ? defaultDecoration
            : null;
    }
    if (resolvedDecorationId) {
        const decorationConfig = getDecorationConfig(resolvedDecorationId);
        if (!decorationConfig) {
            return res.status(400).json({
                success: false,
                error: "Unknown style overlay selected.",
            });
        }
        if (!ownedDecorations.includes(resolvedDecorationId)) {
            return res.status(403).json({
                success: false,
                error:
                    "Purchase this style overlay with VinTokens before applying it.",
            });
        }
        if (decorationConfig.requiresPremium && !premiumState.active) {
            return res.status(403).json({
                success: false,
                error: "Premium subscription required for this style overlay.",
            });
        }
    }

    // Audience segment + org gate (server-authoritative). Talent (b2c) and
    // Studios (b2b) require acting as an organization with marketplace.post.
    // post_org_id is derived from the session's active org, never the body.
    const normalizedAudience =
        typeof audience === "string" && ["c2c", "b2c", "b2b"].includes(audience)
            ? audience
            : "c2c";
    let postOrgId: string | null = null;
    if (normalizedAudience === "b2c" || normalizedAudience === "b2b") {
        const orgId = session.activeOrgId ?? null;
        if (!orgId) {
            return res.status(403).json({
                success: false,
                error: "Post as an organization to publish Talent or Studios listings.",
                createOrgUrl: "/organizations/new",
            });
        }
        if (!(await hasOrgPermission(session, orgId, "marketplace.post"))) {
            return res.status(403).json({
                success: false,
                error: "Your role in this organization can't publish marketplace listings.",
            });
        }
        // The org's listings page tells members that publishing as the
        // organization needs the plan; the boundary has to be here or that is
        // a claim the product does not keep. Archived orgs hold no features.
        if (!(await orgHasFeature(orgId, "marketplace.listings"))) {
            return res.status(403).json({
                success: false,
                error: FEATURE_UPGRADE_COPY["marketplace.listings"],
            });
        }
        postOrgId = orgId;
    }

    try {
        const result = await createMarketplacePostFromWeb({
            postId: typeof postId === "string" ? postId : null,
            authorId: session.user.id,
            title: sanitizedTitle,
            description: sanitizedDescription,
            category: normalizedCategory,
            role: normalizedRoleInput,
            audience: normalizedAudience,
            orgId: postOrgId,
            paymentMethod: sanitizedPaymentMethod,
            paymentUsd: sanitizedPaymentUsd,
            paymentRobux: sanitizedPaymentRobux,
            paymentPercentage: sanitizedPaymentPercentage,
            sourceGuildId:
                typeof sourceGuildId === "string" && sourceGuildId.length
                    ? sourceGuildId
                    : null,
            decorationId: resolvedDecorationId,
            portfolioUrl: sanitizedPortfolioUrl,
            thumbnailUrl: sanitizedImageUrl,
            premiumColor:
                typeof premiumColor === "string" ? premiumColor : null,
            premiumActive: Boolean(premiumState?.active),
        });

        if (!(typeof postId === "string" && postId.trim().length)) {
            void recordFirstMeaningfulAction({
                userId: session.user.id,
                feature: "MARKETPLACE",
                action: "created_marketplace_post",
                req,
                metadata: {
                    postId: result.postId,
                    category: normalizedCategory,
                    role: normalizedRoleInput,
                    sourceGuildId:
                        typeof sourceGuildId === "string" && sourceGuildId.length
                            ? sourceGuildId
                            : null,
                },
            }).catch((error) => {
                console.error("Failed to record VinGrowth marketplace activation:", error);
            });
        }

        return res.json({
            success: true,
            postId: result.postId,
            reviewGuildId: result.reviewGuildId ?? null,
            reviewChannelId: result.reviewChannelId ?? null,
        });
    } catch (error: any) {
        console.error("Failed to create marketplace post:", error);
        return res.status(500).json({
            success: false,
            error:
                error?.message ??
                "Failed to create marketplace post. Please try again later.",
        });
    }
}
