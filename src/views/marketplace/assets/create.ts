// View model for /marketplace/assets/create — publish or revise an asset.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// The same four gates as /marketplace/create, in the same order, plus a fifth
// outcome: a ?listing= that does not resolve is a 404, not an empty form. The
// lookup is scoped to the caller's own sellerId and excludes suspended
// listings, so a listing id from the query can never open someone else's asset.
//
// The decoration list is the part worth reading. Only decorations the seller
// OWNS, that are marketplace-scoped, and whose premium requirement they meet
// are offered, and each carries everything the effect renderer needs — so the
// picker's preview is the effect the listing will actually use rather than a
// still of it.

import { fetchUserProfile } from "@/services/secondProfileService";
import { resolveSubmissionMute } from "@/services/SubmissionMuteService";
import {
    getAllowedAssetFileExtensions,
    getAssetBaseSizeBytes,
} from "@/services/AssetMarketplaceService/storage";
import {
    PREMIUM_ASSET_PLATFORM_FEE_PERCENT,
    STANDARD_ASSET_PLATFORM_FEE_PERCENT,
} from "@/services/AssetMarketplaceService";
import { shouldBypassRobloxVerification } from "@/services/AuthService/localTestProfiles";
import { getDecorationConfig } from "@/services/ExperienceService";
import { isPremiumActive } from "@/services/PremiumService";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import { Prisma } from "@/utils/prisma";
import { queryString } from "../../_context";
import type { ViewLoader, ViewResult } from "../../_types";
import { resolveMarketplaceGate } from "../_gate";

export type AssetCreateState =
    | "verify-roblox"
    | "muted"
    | "accept-terms"
    | "listing-not-found"
    | "ready";

export type AssetDecorationOption = {
    id: string;
    label: string;
    preview: unknown;
    accent: string;
    background: string;
    motion: string;
};

export type AssetCreateData = {
    state: AssetCreateState;
    mute: { until: string | null; reason: string | null } | null;
    premiumActive: boolean;
    /** The platform's cut, which depends on premium. */
    sellerFeePercent: number;
    baseSizeBytes: number;
    allowedFileExtensions: string[];
    /** Marketplace-eligible decorations this seller actually owns. */
    ownedDecorations: AssetDecorationOption[];
    /** The seller's active decoration, when they may still use it. */
    previewDecoration: AssetDecorationOption | null;
    selectedDecorationId: string;
    /** The listing being edited, when ?listing= resolved to one of theirs. */
    editableListing: Record<string, unknown> | null;
};

export const load: ViewLoader<AssetCreateData> = async (
    ctx,
): Promise<ViewResult<AssetCreateData>> => {
    const gate = await resolveMarketplaceGate(ctx, {
        gate: "asset_create",
        path: "/marketplace/assets/create",
        title: "Create Asset Listing",
    });
    if (!gate.ok) return gate.result;
    const session = ctx.session;
    if (!session) {
        return {
            kind: "redirect",
            location: "/login?redirect=/marketplace/assets/create",
        };
    }

    const shell = {
        title: "Create Asset Listing",
        navActive: "/marketplace",
        sessionUser: ctx.sessionUser,
        showStaffNav: ctx.showStaffNav,
    };
    const blank: AssetCreateData = {
        state: "ready",
        mute: null,
        premiumActive: false,
        sellerFeePercent: STANDARD_ASSET_PLATFORM_FEE_PERCENT,
        baseSizeBytes: getAssetBaseSizeBytes(),
        allowedFileExtensions: getAllowedAssetFileExtensions(),
        ownedDecorations: [],
        previewDecoration: null,
        selectedDecorationId: "",
        editableListing: null,
    };
    const blocked = (
        state: AssetCreateState,
        mute: AssetCreateData["mute"] = null,
        status?: number,
    ): ViewResult<AssetCreateData> => ({
        kind: "view",
        status,
        envelope: {
            // A listing that does not resolve is a different page, not the
            // form with nothing in it, so it says so in the title too.
            shell:
                state === "listing-not-found"
                    ? { ...shell, title: "Asset listing not found" }
                    : shell,
            data: { ...blank, state, mute },
        },
    });

    const profile = await fetchUserProfile(session.user.id);
    if (!profile.robloxId && !shouldBypassRobloxVerification(session)) {
        return blocked("verify-roblox");
    }

    const muteStatus = resolveSubmissionMute(profile as never, "marketplace");
    if (muteStatus.active) {
        return blocked("muted", {
            until: muteStatus.until ? muteStatus.until.toISOString() : null,
            reason: muteStatus.reason ?? null,
        });
    }

    const termsAcceptedAt =
        (profile as { marketplaceTermsAcceptedAt?: Date | null })
            .marketplaceTermsAcceptedAt ?? null;
    if (!termsAcceptedAt) return blocked("accept-terms");

    const requestedListingId = (queryString(ctx, "listing") ?? "").trim();
    const editableListing = requestedListingId
        ? await Prisma.assetListing.findFirst({
              where: {
                  id: requestedListingId,
                  sellerId: session.user.id,
                  status: { not: "SUSPENDED" },
              },
              include: {
                  files: true,
                  media: { orderBy: { order: "asc" } },
              },
          })
        : null;
    if (requestedListingId && !editableListing) {
        return blocked("listing-not-found", null, 404);
    }

    const premiumActive = isPremiumActive(profile);
    const activeDecorationId =
        (profile as { activeMarketplaceDecoration?: string | null })
            .activeMarketplaceDecoration ?? null;
    const decorationInventory = Array.isArray(
        (profile as { decorationInventory?: string[] }).decorationInventory,
    )
        ? ((profile as { decorationInventory?: string[] })
              .decorationInventory ?? [])
        : [];
    const decorationConfig = activeDecorationId
        ? getDecorationConfig(activeDecorationId)
        : null;
    // Owned, and still permitted: a decoration bought with premium stops being
    // offered when premium lapses.
    const previewConfig =
        decorationConfig &&
        decorationInventory.includes(decorationConfig.id) &&
        (!decorationConfig.requiresPremium || premiumActive)
            ? decorationConfig
            : null;

    const ownedDecorations: AssetDecorationOption[] = decorationInventory
        .map((id) => getDecorationConfig(id))
        .filter((pack): pack is NonNullable<typeof pack> => Boolean(pack))
        .filter((pack) => pack.scopes.includes("marketplace"))
        .filter((pack) => !pack.requiresPremium || premiumActive)
        .map((pack) => ({
            id: pack.id,
            label: pack.label,
            preview: pack.preview ?? null,
            accent: pack.accent,
            background: pack.background,
            motion: pack.motion ?? "drift",
        }));

    const editableDecorationId =
        editableListing?.listingDecoration &&
        ownedDecorations.some(
            (item) => item.id === editableListing.listingDecoration,
        )
            ? editableListing.listingDecoration
            : null;
    const selectedDecorationId =
        editableDecorationId ?? (previewConfig ? previewConfig.id : "");

    return {
        kind: "view",
        envelope: {
            shell,
            data: {
                ...blank,
                state: "ready",
                premiumActive,
                sellerFeePercent: premiumActive
                    ? PREMIUM_ASSET_PLATFORM_FEE_PERCENT
                    : STANDARD_ASSET_PLATFORM_FEE_PERCENT,
                ownedDecorations,
                previewDecoration: previewConfig
                    ? {
                          id: previewConfig.id,
                          label: previewConfig.label,
                          preview: previewConfig.preview ?? null,
                          accent: previewConfig.accent,
                          background: previewConfig.background,
                          motion: previewConfig.motion ?? "drift",
                      }
                    : null,
                selectedDecorationId,
                editableListing: editableListing
                    ? {
                          listingId: editableListing.id,
                          status: editableListing.status,
                          title: editableListing.title,
                          shortDescription:
                              editableListing.shortDescription ?? "",
                          description: editableListing.description,
                          includedItems: editableListing.includedItems ?? "",
                          importInstructions:
                              editableListing.importInstructions ?? "",
                          priceUsd: editableListing.priceUsd ?? "",
                          compareAtUsd: editableListing.compareAtUsd ?? "",
                          category: editableListing.category ?? "models",
                          assetType: editableListing.assetType ?? "",
                          sku: editableListing.sku ?? "",
                          version: editableListing.version ?? "",
                          requirements: editableListing.requirements ?? "",
                          compatibility: editableListing.compatibility ?? "",
                          licenseTerms: editableListing.licenseTerms ?? "",
                          thumbnailUrl: editableListing.thumbnailUrl ?? "",
                          previewModelUrl:
                              editableListing.previewModelUrl ?? "",
                          watermarkText: editableListing.watermarkText ?? "",
                          watermarkUrl: editableListing.watermarkUrl ?? "",
                          contributors: editableListing.contributors ?? [],
                          consentStatement:
                              editableListing.consentStatement ?? "",
                          tags: editableListing.tags ?? [],
                          listingDecoration: selectedDecorationId,
                          files: editableListing.files.map((file) => ({
                              fileName: file.fileName,
                              originalName: file.originalName,
                              size: file.size,
                              mimeType: file.mimeType,
                              storagePath: file.storagePath,
                              previewUrl: file.previewUrl,
                              fileType: file.fileType,
                              oversizeUnits: file.oversizeUnits,
                              oversizeFeeUsd: file.oversizeFeeUsd,
                          })),
                          media: editableListing.media.map((item) => ({
                              url: item.url,
                              path: item.url,
                              // Signed here: the preview path is private and the
                              // signature is a read-side concern.
                              displayUrl: item.url.startsWith(
                                  "/api/media/assets/previews",
                              )
                                  ? signMediaPath(item.url)
                                  : item.url,
                              caption: item.caption,
                              originalName:
                                  item.url.split("/").pop() ?? "Preview",
                          })),
                      }
                    : null,
            },
        },
    };
};

export default load;
