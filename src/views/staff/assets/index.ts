import { createCsrfToken } from "@/services/AuthService/csrf";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    hasAnyDepartmentOf,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    listPendingAssetListings,
    listSellerLicenseApplications,
} from "@/services/AssetMarketplaceService";
import { Prisma } from "@/utils/prisma";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import type { ViewContext, ViewResult } from "../../_types";

const normalizeSignedPreview = (url?: string | null) =>
    url?.startsWith("/api/media/assets/previews")
        ? signMediaPath(url)
        : (url ?? null);

const licenseAnswerKeys = [
    "displayName",
    "timezone",
    "languages",
    "summary",
    "teamOverview",
    "ownershipProof",
    "pipelineSummary",
    "supportPlan",
    "inclusionStatement",
] as const;

const readLicenseAnswers = (value: unknown) => {
    const raw =
        value && typeof value === "object"
            ? (value as Record<string, unknown>)
            : {};
    const answers = Object.fromEntries(
        licenseAnswerKeys.map((key) => [
            key,
            raw[key] ? String(raw[key]) : null,
        ]),
    ) as Record<(typeof licenseAnswerKeys)[number], string | null>;
    const documents = Array.isArray(raw.documents)
        ? raw.documents.flatMap((doc) => {
              if (!doc?.url) return [];
              const rawUrl = String(doc.url);
              const url = rawUrl.startsWith("/api/media/documents")
                  ? signMediaPath(rawUrl)
                  : rawUrl;
              return [
                  { url, label: String(doc.originalName ?? "Proof document") },
              ];
          })
        : [];
    return { answers, documents };
};

export const load = async (ctx: ViewContext) => {
    const session = ctx.session;
    const shell = {
        title: "Asset review",
        navActive: "/staff/assets",
        sessionUser: ctx.sessionUser,
        showStaffNav: true,
    };
    if (!session) {
        return {
            kind: "view",
            status: 401,
            envelope: { shell, data: { state: "sign_in" } },
        } as const;
    }
    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const access = await resolveStaffAccessSnapshot(session.user.id);
    const canReviewListings =
        isSuperuser || hasDepartment(access, "marketplace");
    const canReviewLicenses =
        isSuperuser ||
        hasAnyDepartmentOf(access, ["marketplace", "admissions_evaluators"]);
    const canReviewDisputes =
        isSuperuser ||
        hasDepartment(access, "marketplace") ||
        hasDepartment(access, "scam_investigation");
    const canReviewPayouts =
        isSuperuser || hasDepartment(access, "marketplace");
    const canClaimMarketplace =
        isSuperuser || hasDepartment(access, "marketplace");
    const canClaimScam =
        isSuperuser || hasDepartment(access, "scam_investigation");
    const isAuthorized =
        canReviewListings ||
        canReviewLicenses ||
        canReviewDisputes ||
        canReviewPayouts;
    if (!isAuthorized) {
        return {
            kind: "view",
            status: 403,
            envelope: { shell, data: { state: "forbidden" } },
        } as const;
    }

    const [pendingListings, pendingLicenses, disputes, payoutRequests] =
        await Promise.all([
            canReviewListings ? listPendingAssetListings(20) : [],
            canReviewLicenses ? listSellerLicenseApplications(20) : [],
            canReviewDisputes
                ? Prisma.assetPurchase.findMany({
                      where: { status: "DISPUTED" },
                      orderBy: { createdAt: "desc" },
                      take: 20,
                      select: {
                          id: true,
                          listingId: true,
                          buyerId: true,
                          sellerId: true,
                          disputeTicketId: true,
                          disputeClaimedMarketplaceId: true,
                          disputeClaimedScamId: true,
                          listing: { select: { title: true } },
                      },
                  })
                : [],
            canReviewPayouts
                ? Prisma.assetPayoutRequest.findMany({
                      where: { status: "PENDING" },
                      orderBy: { requestedAt: "asc" },
                      take: 20,
                      select: {
                          id: true,
                          sellerId: true,
                          requestedAt: true,
                          payoutMethod: true,
                          amountUsd: true,
                          robuxAmount: true,
                          robloxId: true,
                          robloxGroupId: true,
                          groupMembershipVerified: true,
                          seller: { select: { assetBalanceUsd: true } },
                      },
                  })
                : [],
        ]);

    return {
        kind: "view",
        envelope: {
            shell,
            data: {
                state: "ready" as const,
                canReviewListings,
                canReviewLicenses,
                canReviewDisputes,
                canReviewPayouts,
                canClaimMarketplace,
                canClaimScam,
                csrfToken: createCsrfToken(session.id),
                pendingListings: pendingListings.map((listing) => ({
                    id: listing.id,
                    title: listing.title,
                    sellerId: listing.sellerId,
                    priceUsd: listing.priceUsd,
                    thumbnailUrl: normalizeSignedPreview(
                        listing.thumbnailUrl ?? listing.media?.[0]?.url,
                    ),
                    previewModelUrl: listing.previewModelUrl,
                    fileCount: listing.files?.length ?? 0,
                    reviewCount: listing.reviews?.length ?? 0,
                    requiredApprovals: listing.requiredApprovals,
                    watermarkUrl: listing.watermarkUrl,
                    watermarkText: listing.watermarkText,
                    includedItems: listing.includedItems,
                    requirements: listing.requirements,
                    compatibility: listing.compatibility,
                    importInstructions: listing.importInstructions,
                    licenseTerms: listing.licenseTerms,
                })),
                pendingLicenses: pendingLicenses.map(
                    ({
                        sellerId,
                        skillRole,
                        portfolioUrl,
                        assetTypes,
                        collaborators,
                        applicationData,
                    }) => ({
                        sellerId,
                        skillRole,
                        portfolioUrl,
                        assetTypes,
                        collaborators,
                        ...readLicenseAnswers(applicationData),
                    }),
                ),
                disputes: disputes.map(
                    ({
                        disputeClaimedMarketplaceId,
                        disputeClaimedScamId,
                        ...dispute
                    }) => ({
                        ...dispute,
                        marketplaceClaimed: Boolean(
                            disputeClaimedMarketplaceId,
                        ),
                        scamClaimed: Boolean(disputeClaimedScamId),
                    }),
                ),
                payoutRequests,
            },
        },
    } satisfies ViewResult<unknown>;
};
