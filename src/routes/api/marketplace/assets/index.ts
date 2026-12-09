import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { recordAssetSearch } from "@/services/AssetRecommendationService";
import {
    buildPublicIdentityMap,
    redactAssetListingsForPublic,
    resolveMarketplaceDiscordSession,
    resolveMarketplaceViewer,
} from "@/services/AuthService/marketplaceAccess";
import { fetchUserProfile } from "@/services/secondProfileService";
import { shouldBypassRobloxVerification } from "@/services/AuthService/localTestProfiles";
import { resolveSubmissionMute } from "@/services/SubmissionMuteService";
import {
    createAssetListingFromWeb,
    updateAssetListingFromWeb,
    queryAssetListings,
    type AssetQueryOptions,
    calculateAssetPlatformFee,
} from "@/services/AssetMarketplaceService";
import { sanitizeOptionalText, sanitizeUserText } from "@/utils/textFilter";
import { isPremiumActive } from "@/services/PremiumService";
import { getDecorationConfig } from "@/services/ExperienceService";
import { resolveMarketplaceStatus } from "@/services/MarketplaceStatusService";
import { recordFirstMeaningfulAction } from "@/community/telemetry";

const parsePositiveInt = (value: unknown, fallback: number) => {
    if (typeof value !== "string") return fallback;
    const parsed = parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const parseOptionalNumber = (value: unknown) => {
    if (typeof value !== "string" && typeof value !== "number") return null;
    const parsed = typeof value === "number" ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : null;
};

const parseAssetSort = (value: unknown): AssetQueryOptions["sort"] => {
    if (typeof value !== "string") return undefined;
    if (
        value === "newest" ||
        value === "price_asc" ||
        value === "price_desc" ||
        value === "rating" ||
        value === "popular"
    ) {
        return value;
    }
    return undefined;
};

const normalizeUrl = (value: unknown) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("/")) return trimmed;
    if (!/^https?:\/\//i.test(trimmed)) return null;
    return trimmed;
};

export async function GET(req: Request, res: Response) {
    try {
        // Reads are public, but a viewer who cannot interact must never receive
        // another member's Discord identity. This is the same choke point the
        // storefront SSR path uses; asset-market.js calls THIS endpoint for
        // every search, chip filter and "Load more", so redacting here is what
        // keeps the redacted first paint redacted.
        const session = resolveSessionFromRequest(req);
        const viewer = await resolveMarketplaceViewer(session);

        // Optional id-scoped lookup (saved lists, cart hydration). Bounded so
        // it can never become a bulk export endpoint.
        const ids =
            typeof req.query.ids === "string"
                ? req.query.ids
                      .split(",")
                      .map((value) => value.trim())
                      .filter(Boolean)
                      .slice(0, 48)
                : undefined;
        const options: AssetQueryOptions = {
            page: parsePositiveInt(req.query.page, 1),
            pageSize: parsePositiveInt(req.query.pageSize, 12),
            ids: ids && ids.length ? ids : undefined,
            category:
                typeof req.query.category === "string"
                    ? req.query.category
                    : undefined,
            assetType:
                typeof req.query.assetType === "string"
                    ? req.query.assetType
                    : undefined,
            search:
                typeof req.query.search === "string"
                    ? req.query.search.trim().slice(0, 120)
                    : undefined,
            // Redacting the OUTPUT is not enough. Honouring a snowflake as an
            // INPUT filter is a de-anonymisation oracle: a public caller can
            // confirm "is this snowflake the seller of anything?" and enumerate
            // that user's whole catalogue, reconstructing exactly the mapping the
            // redactor severs. A public viewer is never handed a sellerId, and
            // asset-market.js already refuses to send one, so ignoring it here
            // costs nothing.
            sellerId:
                !viewer.isPublic && typeof req.query.sellerId === "string"
                    ? req.query.sellerId
                    : undefined,
            sort: parseAssetSort(req.query.sort),
            minPriceUsd: parseOptionalNumber(req.query.minPriceUsd),
            maxPriceUsd: parseOptionalNumber(req.query.maxPriceUsd),
            tag:
                typeof req.query.tag === "string"
                    ? req.query.tag.trim().slice(0, 50).toLowerCase()
                    : undefined,
        };

        const rawResult = await queryAssetListings(options);
        // `queryAssetListings` hands back cached objects; the redaction helpers
        // return copies, so a public request can never poison the cache for a
        // signed-in one.
        const result = viewer.isPublic
            ? {
                  ...rawResult,
                  listings: redactAssetListingsForPublic(
                      rawResult.listings,
                      await buildPublicIdentityMap(
                          rawResult.listings.map((listing) => listing.seller?.id),
                      ),
                  ),
              }
            : rawResult;

        // Discovery signal: searches feed the "Picked for you" shelf. Fire
        // and forget, never let telemetry slow a listings response.
        if (!options.ids && (options.search || options.category || options.assetType || options.tag)) {
            if (session?.user.id) {
                void recordAssetSearch(session.user.id, {
                    query: options.search ?? null,
                    category: options.category ?? null,
                    assetType: options.assetType ?? null,
                    tag: options.tag ?? null,
                }).catch(() => null);
            }
        }

        return res.json({ success: true, result });
    } catch (error) {
        console.error("Failed to fetch asset listings:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to fetch asset listings.",
        });
    }
}

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const userProfile = await fetchUserProfile(session.user.id);
    if (!userProfile) {
        return res.status(500).json({
            success: false,
            error: "Unable to load your profile. Please try again.",
        });
    }

    const muteStatus = resolveSubmissionMute(userProfile as any, "marketplace");
    if (muteStatus.active) {
        return res.status(403).json({
            success: false,
            error: `Marketplace publishing is muted until ${
                muteStatus.until?.toLocaleString() ?? "further notice"
            }. ${muteStatus.reason ? `Reason: ${muteStatus.reason}` : ""}`.trim(),
        });
    }

    if (!userProfile.robloxId && !shouldBypassRobloxVerification(session)) {
        return res.status(403).json({
            success: false,
            error: "Verify your Roblox account before publishing assets.",
        });
    }

    const marketplaceTermsAcceptedAt =
        (userProfile as { marketplaceTermsAcceptedAt?: Date | null })
            .marketplaceTermsAcceptedAt ?? null;
    if (!marketplaceTermsAcceptedAt) {
        return res.status(403).json({
            success: false,
            error: "Accept the VinDevs marketplace terms before publishing assets.",
        });
    }

    const {
        listingId,
        title,
        description,
        shortDescription,
        priceUsd,
        compareAtUsd,
        sku,
        category,
        assetType,
        tags,
        contributors,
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
        sourceGuildId,
        files,
        media,
    } = req.body ?? {};

    const sanitizedTitle =
        typeof title === "string" ? sanitizeUserText(title) : "";
    const sanitizedDescription =
        typeof description === "string" ? sanitizeUserText(description) : "";
    const sanitizedShort = sanitizeOptionalText(
        typeof shortDescription === "string" ? shortDescription : null
    );
    const sanitizedIncluded =
        typeof includedItems === "string" ? sanitizeUserText(includedItems) : "";
    const sanitizedImport =
        typeof importInstructions === "string" ? sanitizeUserText(importInstructions) : "";
    const sanitizedRequirements = sanitizeOptionalText(
        typeof requirements === "string" ? requirements : null
    );
    const sanitizedCompatibility = sanitizeOptionalText(
        typeof compatibility === "string" ? compatibility : null
    );
    const sanitizedLicenseTerms = sanitizeOptionalText(
        typeof licenseTerms === "string" ? licenseTerms : null
    );
    const sanitizedVersion = sanitizeOptionalText(
        typeof version === "string" ? version : null
    );

    if (!sanitizedTitle || sanitizedTitle.trim().length < 4) {
        return res.status(400).json({
            success: false,
            error: "Title must be at least 4 characters.",
        });
    }

    if (!sanitizedDescription || sanitizedDescription.trim().length < 20) {
        return res.status(400).json({
            success: false,
            error: "Description must be at least 20 characters.",
        });
    }
    if (!sanitizedIncluded || sanitizedIncluded.trim().length < 10) {
        return res.status(400).json({
            success: false,
            error: "Describe what is included with this asset.",
        });
    }
    if (!sanitizedImport || sanitizedImport.trim().length < 10) {
        return res.status(400).json({
            success: false,
            error: "Provide clear import instructions.",
        });
    }

    const numericPriceUsd = parseOptionalNumber(priceUsd);
    if (numericPriceUsd === null) {
        return res.status(400).json({
            success: false,
            error: "Provide a USD price for this asset.",
        });
    }
    if (numericPriceUsd <= 0) {
        return res.status(400).json({
            success: false,
            error: "USD price must be greater than zero.",
        });
    }

    const rawFiles = Array.isArray(files) ? files : [];
    const rawMedia = Array.isArray(media) ? media : [];
    const normalizedContributors = Array.isArray(contributors)
        ? contributors.map((value) => sanitizeUserText(String(value))).filter(Boolean)
        : typeof contributors === "string"
        ? contributors
              .split(",")
              .map((value) => sanitizeUserText(value.trim()))
              .filter(Boolean)
        : [];
    const sanitizedConsent = sanitizeOptionalText(
        typeof consentStatement === "string" ? consentStatement : null
    );
    const normalizedMedia = rawMedia
        .map((item) => {
            const url = normalizeUrl(item?.url);
            if (!url) return null;
            return {
                url,
                caption:
                    typeof item?.caption === "string"
                        ? sanitizeUserText(item.caption)
                        : null,
            };
        })
        .filter(Boolean) as Array<{ url: string; caption?: string | null }>;
    const normalizedFiles = rawFiles
        .map((file) => {
            if (!file || typeof file !== "object") return null;
            if (typeof file.storagePath !== "string" || !file.storagePath.trim()) {
                return null;
            }
            return {
                fileName: String(file.fileName ?? ""),
                originalName: String(file.originalName ?? ""),
                size: Number(file.size ?? 0),
                mimeType: String(file.mimeType ?? ""),
                storagePath: String(file.storagePath ?? ""),
                previewUrl: typeof file.previewUrl === "string" ? file.previewUrl : null,
                fileType: typeof file.fileType === "string" ? file.fileType : null,
                oversizeUnits: Number.isFinite(Number(file.oversizeUnits))
                    ? Number(file.oversizeUnits)
                    : 0,
                oversizeFeeUsd: Number.isFinite(Number(file.oversizeFeeUsd))
                    ? Number(file.oversizeFeeUsd)
                    : undefined,
            };
        })
        .filter(Boolean) as Array<{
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

    if (!normalizedFiles.length) {
        return res.status(400).json({
            success: false,
            error: "Upload at least one asset file.",
        });
    }
    if (normalizedFiles.some((file) => file.size <= 0)) {
        return res.status(400).json({
            success: false,
            error: "Uploaded asset files cannot be empty.",
        });
    }
    if (!normalizedMedia.length && typeof thumbnailUrl !== "string") {
        return res.status(400).json({
            success: false,
            error: "Upload at least one preview image or provide a thumbnail URL.",
        });
    }
    if (normalizedContributors.length && !sanitizedConsent) {
        return res.status(400).json({
            success: false,
            error: "Provide a contributor consent statement.",
        });
    }

    // Optional per-listing decoration: must be a style the seller actually owns
    // (and is allowed to use). Anything invalid is silently dropped so the
    // listing simply inherits the seller's active decoration / no style.
    let resolvedListingDecoration: string | null = null;
    if (typeof listingDecoration === "string" && listingDecoration.trim()) {
        const decorationId = listingDecoration.trim();
        const decorationConfig = getDecorationConfig(decorationId);
        const inventory = Array.isArray(
            (userProfile as { decorationInventory?: string[] }).decorationInventory
        )
            ? ((userProfile as { decorationInventory?: string[] })
                  .decorationInventory ?? [])
            : [];
        const owned = inventory.includes(decorationId);
        const premiumOk =
            !decorationConfig?.requiresPremium || isPremiumActive(userProfile);
        if (
            decorationConfig &&
            decorationConfig.scopes.includes("marketplace") &&
            owned &&
            premiumOk
        ) {
            resolvedListingDecoration = decorationId;
        }
    }

    try {
        const listingInput = {
            sellerId: session.user.id,
            title: sanitizedTitle,
            description: sanitizedDescription,
            shortDescription: sanitizedShort ?? null,
            priceUsd: numericPriceUsd,
            compareAtUsd: parseOptionalNumber(compareAtUsd),
            sku: sanitizeOptionalText(typeof sku === "string" ? sku : null),
            category:
                typeof category === "string" && category.trim().length
                    ? category.trim().toLowerCase()
                    : null,
            assetType:
                typeof assetType === "string" && assetType.trim().length
                    ? assetType.trim().toLowerCase()
                    : null,
            tags: Array.isArray(tags)
                ? tags.map((tag) => sanitizeUserText(String(tag)))
                : typeof tags === "string"
                ? tags
                      .split(",")
                      .map((tag) => sanitizeUserText(tag.trim()))
                      .filter(Boolean)
                : [],
            contributors: normalizedContributors,
            consentStatement: sanitizedConsent ?? null,
            includedItems: sanitizedIncluded,
            requirements: sanitizedRequirements ?? null,
            compatibility: sanitizedCompatibility ?? null,
            importInstructions: sanitizedImport,
            licenseTerms: sanitizedLicenseTerms ?? null,
            version: sanitizedVersion ?? null,
            thumbnailUrl: normalizeUrl(thumbnailUrl),
            previewModelUrl: normalizeUrl(previewModelUrl),
            watermarkText:
                typeof watermarkText === "string" && watermarkText.trim().length
                    ? watermarkText.trim()
                    : null,
            watermarkUrl: normalizeUrl(watermarkUrl),
            listingDecoration: resolvedListingDecoration,
            sourceGuildId:
                typeof sourceGuildId === "string" && sourceGuildId.trim().length
                    ? sourceGuildId.trim()
                    : null,
            files: normalizedFiles,
            media: normalizedMedia,
        };
        const listing =
            typeof listingId === "string" && listingId.trim().length
                ? await updateAssetListingFromWeb({
                      listingId: listingId.trim(),
                      ...listingInput,
                  })
                : await createAssetListingFromWeb(listingInput);

        if (!(typeof listingId === "string" && listingId.trim().length)) {
            void recordFirstMeaningfulAction({
                userId: session.user.id,
                feature: "ASSET_MARKETPLACE",
                action: "created_asset_listing",
                req,
                metadata: {
                    listingId: listing.id,
                    status: listing.status,
                    priceUsd: numericPriceUsd ?? null,
                },
            }).catch((error) => {
                console.error("Failed to record VinGrowth asset activation:", error);
            });
        }

        const feePercent = calculateAssetPlatformFee(
            numericPriceUsd,
            isPremiumActive(userProfile)
        );

        return res.json({
            success: true,
            listingId: listing.id,
            feePercent,
            status: listing.status,
            overallStatus: resolveMarketplaceStatus(listing.status),
        });
    } catch (error) {
        console.error("Failed to create or update asset listing:", error);
        return res.status(500).json({
            success: false,
            error:
                error instanceof Error && error.message
                    ? error.message
                    : "Failed to save asset listing. Please try again later.",
        });
    }
}
