import type Stripe from "stripe";
import Configuration from "@/Configuration";
import { Prisma } from "@utils/prisma";
import { creditVinTokens } from "@/services/ExperienceService";
import { grantPremium } from "@/services/PremiumService";
import { isPremiumActive } from "@/services/PremiumService";
import { getStripePackById } from "@/services/Payments/catalog";
import { applyOrgPaidTerm } from "@/services/OrganizationService/entitlements";
import { recordOrgActivity } from "@/services/OrgActivityService";
import { resolvePromotionTier } from "@/services/Payments/promotionTiers";
import { calculateAssetPlatformFee } from "@/services/AssetMarketplaceService";
import { recordMarketplaceSignal } from "@/services/MarketplaceSignalService";
import { recordGrowthEvent, type GrowthFeatureKey } from "@/community/telemetry";
import {
    getDealStage,
    isDealTerminalStage,
    markDealFunded,
} from "@/services/MiddlemanService/dealFlow";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { creditGameProjectBalance } from "@/services/GameWorkspace";
import { componentsV2Payload } from "@/utils/discordComponentsV2";
import { logError, logInfo, logWarn } from "@/utils/logger";

const parsePositiveInt = (value: unknown) => {
    const num = typeof value === "number" ? value : Number(value);
    const parsed = Number.isFinite(num) ? Math.trunc(num) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

// Prisma unique-constraint violation (e.g. two webhook deliveries racing to
// create the same providerId row). Detected by code so we don't need the
// Prisma namespace import here.
const isUniqueConstraintError = (error: unknown) =>
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "P2002";

const resolveAmountUsd = (
    session: Stripe.Checkout.Session,
    fallback: number | null
) => {
    if (typeof session.amount_total === "number") {
        const amount = session.amount_total / 100;
        return Number.isFinite(amount) ? Number(amount.toFixed(2)) : fallback;
    }
    return fallback;
};

const parseListingIds = (value: unknown) => {
    if (typeof value !== "string") return [];
    return value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
};

const resolveType = (typeHint: unknown, packType?: string | null) => {
    if (packType) return packType;
    if (typeof typeHint !== "string") return null;
    if (
        typeHint === "vintokens" ||
        typeHint === "premium" ||
        typeHint === "asset_purchase" ||
        typeHint === "middleman" ||
        typeHint === "promoted_game" ||
        typeHint === "paywall" ||
        typeHint === "portfolio_importer_subscription" ||
        typeHint === "org_plan" ||
        typeHint === "project_credits"
    ) {
        return typeHint;
    }
    return null;
};

export type StripeFulfillmentResult = {
    status: "completed" | "ignored" | "failed";
    transactionId?: string;
    reason?: string;
};

const isSessionPaid = (session: Stripe.Checkout.Session) => {
    const paymentStatus = session.payment_status ?? "unpaid";
    if (paymentStatus === "paid" || paymentStatus === "no_payment_required") {
        return true;
    }
    const status = session.status ?? "open";
    if (status === "complete") {
        if (typeof session.amount_total === "number" && session.amount_total <= 0) {
            return true;
        }
        if (session.payment_intent || session.subscription) {
            return true;
        }
    }
    return false;
};

const growthFeatureForPaymentType = (type: string | null): GrowthFeatureKey => {
    if (type === "premium") return "PREMIUM";
    if (type === "asset_purchase") return "ASSET_MARKETPLACE";
    if (type === "middleman" || type === "project_credits") return "MIDDLEMAN";
    if (type === "portfolio_importer_subscription") return "PORTFOLIO";
    if (type === "promoted_game" || type === "paywall") return "MARKETPLACE";
    if (type === "org_plan") return "ORGANIZATION";
    return "UNKNOWN";
};

export const fulfillStripeCheckoutSession = async (
    session: Stripe.Checkout.Session
): Promise<StripeFulfillmentResult> => {
    const paymentStatus = session.payment_status ?? "unpaid";
    if (!isSessionPaid(session)) {
        logWarn("Stripe fulfillment ignored (unpaid)", {
            sessionId: session.id,
            status: session.status,
            paymentStatus,
            amountTotal: session.amount_total,
        });
        return { status: "ignored", reason: "unpaid" };
    }

    const metadata = session.metadata ?? {};
    const userId = metadata.userId ?? session.client_reference_id;
    if (!userId) {
        logError("Stripe fulfillment missing user id", undefined, {
            sessionId: session.id,
            metadata,
            clientReference: session.client_reference_id,
        });
        return { status: "failed", reason: "missing_user" };
    }

    const providerId = session.id;
    const existing = await Prisma.paymentTransaction.findUnique({
        where: { providerId },
    });
    if (existing?.status === "completed") {
        return { status: "completed", transactionId: existing.id, reason: "already" };
    }
    if (existing?.status === "processing") {
        // A concurrent webhook delivery (e.g. checkout.session.completed +
        // async_payment_succeeded, or a Stripe retry) is already fulfilling this
        // session. Bail rather than double-credit, creditVinTokens/grantPremium
        // are not internally idempotent.
        return {
            status: "ignored",
            transactionId: existing.id,
            reason: "in_progress",
        };
    }

    const packId = metadata.packId ?? null;
    const typeHint = metadata.type ?? null;
    const pack = packId ? getStripePackById(packId) : null;
    const resolvedType = resolveType(typeHint, pack?.type ?? null);

    if (!resolvedType) {
        logError("Stripe fulfillment missing type", undefined, {
            sessionId: session.id,
            metadata,
            packId,
            typeHint,
        });
        return { status: "failed", reason: "missing_type" };
    }

    const vinTokens =
        resolvedType === "vintokens"
            ? pack?.type === "vintokens"
                ? pack.tokens
                : parsePositiveInt(metadata.vinTokens)
            : null;
    const premiumDays =
        resolvedType === "premium"
            ? pack?.type === "premium"
                ? pack.days
                : parsePositiveInt(metadata.premiumDays)
            : null;

    if (resolvedType === "vintokens" && !vinTokens) {
        logError("Stripe fulfillment missing token amount", undefined, {
            sessionId: session.id,
            metadata,
            packId,
        });
        return { status: "failed", reason: "missing_tokens" };
    }
    if (resolvedType === "premium" && !premiumDays) {
        logError("Stripe fulfillment missing premium days", undefined, {
            sessionId: session.id,
            metadata,
            packId,
        });
        return { status: "failed", reason: "missing_premium_days" };
    }

    // An org plan is worthless without knowing which org it bought. Bail before
    // a transaction row is written rather than crediting nobody.
    const orgId =
        resolvedType === "org_plan" && typeof metadata.orgId === "string"
            ? metadata.orgId
            : null;
    if (resolvedType === "org_plan" && !orgId) {
        logError("Stripe fulfillment missing org id", undefined, {
            sessionId: session.id,
            metadata,
            packId,
        });
        return { status: "failed", reason: "missing_org" };
    }

    const amountUsd = resolveAmountUsd(session, pack ? pack.amountUsd : null);

    let transaction;
    if (existing) {
        transaction = await Prisma.paymentTransaction.update({
            where: { id: existing.id },
            data: {
                status: "processing",
                amountUsd: amountUsd ?? existing.amountUsd ?? null,
                vinTokens: vinTokens ?? existing.vinTokens ?? null,
                premiumDays: premiumDays ?? existing.premiumDays ?? null,
            },
        });
    } else {
        try {
            transaction = await Prisma.paymentTransaction.create({
                data: {
                    provider: "stripe",
                    providerId,
                    userId,
                    orgId,
                    type: resolvedType,
                    status: "processing",
                    amountUsd: amountUsd ?? null,
                    vinTokens: vinTokens ?? null,
                    premiumDays: premiumDays ?? null,
                    metadata: {
                        packId,
                        paymentStatus,
                        listingIds:
                            resolvedType === "asset_purchase"
                                ? metadata.listingIds
                                : null,
                        caseId: resolvedType === "middleman" ? metadata.caseId : null,
                        portfolioId:
                            resolvedType === "portfolio_importer_subscription"
                                ? metadata.portfolioId
                                : null,
                        paymentIntentId:
                            typeof session.payment_intent === "string"
                                ? session.payment_intent
                                : null,
                        subscriptionId:
                            typeof session.subscription === "string"
                                ? session.subscription
                                : null,
                        customerId:
                            typeof session.customer === "string"
                                ? session.customer
                                : null,
                    },
                },
            });
        } catch (error) {
            if (isUniqueConstraintError(error)) {
                // Lost the create race with a concurrent delivery, which now
                // owns fulfillment. Reflect its state rather than fulfilling
                // again.
                const claimed = await Prisma.paymentTransaction.findUnique({
                    where: { providerId },
                });
                return claimed?.status === "completed"
                    ? {
                          status: "completed",
                          transactionId: claimed.id,
                          reason: "already",
                      }
                    : {
                          status: "ignored",
                          transactionId: claimed?.id,
                          reason: "in_progress",
                      };
            }
            throw error;
        }
    }

    try {
        logInfo("Stripe fulfillment start", {
            sessionId: session.id,
            userId,
            type: resolvedType,
            paymentStatus,
            amountTotal: session.amount_total,
            packId,
            vinTokens,
            premiumDays,
        });
        if (resolvedType === "vintokens") {
            const result = await creditVinTokens(userId, vinTokens ?? 0);
            logInfo("Stripe fulfillment tokens credited", {
                sessionId: session.id,
                userId,
                vinTokens,
                balance: result?.vinTokens,
            });
        } else if (resolvedType === "premium") {
            const days =
                premiumDays ??
                Configuration.premium.defaultTermDays ??
                30;
            const premiumState = await grantPremium(userId, days);
            logInfo("Stripe fulfillment premium granted", {
                sessionId: session.id,
                userId,
                days,
                expiresAt: premiumState?.expiresAt,
            });
        } else if (resolvedType === "org_plan") {
            // Term length and seat count come from the catalog pack, never from
            // client-supplied metadata: the metadata rides through the browser,
            // so trusting it would let anyone buy a 100-year plan for $99. The
            // metadata copy is only a fallback for a pack that has since been
            // renamed in the catalog.
            const days =
                pack?.type === "org_plan"
                    ? pack.days
                    : (parsePositiveInt(metadata.planDays) ?? 365);
            const seats =
                pack?.type === "org_plan"
                    ? pack.seats
                    : (parsePositiveInt(metadata.planSeats) ?? null);

            const organization = await applyOrgPaidTerm({
                orgId: orgId!,
                planKey: packId ?? "org-annual",
                days,
                paymentTransactionId: transaction.id,
                stripeCustomerId:
                    typeof session.customer === "string" ? session.customer : null,
                seatLimit: seats,
            });

            void recordOrgActivity({
                orgId: orgId!,
                actorId: userId,
                action: "plan.activated",
                category: "settings",
                targetLabel: pack?.type === "org_plan" ? pack.label : "Organization plan",
                targetHref: `/organizations/${organization.slug}/billing`,
                metadata: { days, seats, amountUsd },
            });

            logInfo("Stripe fulfillment org plan activated", {
                sessionId: session.id,
                userId,
                orgId,
                packId,
                days,
                seats,
                expiresAt: organization.planCurrentPeriodEnd,
            });
        } else if (resolvedType === "asset_purchase") {
            const listingIds = parseListingIds(metadata.listingIds);
            if (!listingIds.length) {
                throw new Error("Stripe asset purchase missing listing IDs.");
            }

            const listings = await Prisma.assetListing.findMany({
                where: {
                    id: { in: listingIds },
                    status: "APPROVED",
                },
                include: {
                    seller: {
                        select: {
                            premiumAccess: true,
                            premiumExpiresAt: true,
                        },
                    },
                },
            });
            if (listings.length !== listingIds.length) {
                throw new Error("Stripe asset purchase listings mismatch.");
            }

            const totalUsd = Number(
                listings
                    .reduce((sum, listing) => sum + (listing.priceUsd ?? 0), 0)
                    .toFixed(2)
            );
            if (Number.isFinite(totalUsd)) {
                await Prisma.paymentTransaction.update({
                    where: { id: transaction.id },
                    data: { amountUsd: totalUsd },
                });
            }

            const holdUntil = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
            await Prisma.$transaction(async (tx) => {
                for (const listing of listings) {
                    if (!listing.priceUsd) {
                        throw new Error("Stripe asset purchase missing USD pricing.");
                    }
                    const existingPurchase = await tx.assetPurchase.findFirst({
                        where: {
                            listingId: listing.id,
                            buyerId: userId,
                        },
                    });
                    if (existingPurchase) continue;
                    const feePercent = calculateAssetPlatformFee(
                        listing.priceUsd,
                        isPremiumActive(listing.seller)
                    );
                    const feeUsd = Math.max(
                        0,
                        Number(((listing.priceUsd * feePercent) / 100).toFixed(2))
                    );
                    await tx.assetPurchase.create({
                        data: {
                            listingId: listing.id,
                            buyerId: userId,
                            sellerId: listing.sellerId,
                            status: "HELD",
                            amountUsd: listing.priceUsd,
                            platformFeePercent: feePercent,
                            platformFeeUsd: feeUsd,
                            holdUntil,
                        },
                    });
                }
            });
            logInfo("Stripe fulfillment asset purchase recorded", {
                sessionId: session.id,
                userId,
                listingIds,
            });
        } else if (resolvedType === "middleman") {
            const caseId = typeof metadata.caseId === "string" ? metadata.caseId : null;
            if (!caseId) {
                throw new Error("Stripe middleman payment missing case ID.");
            }
            const caseRecord = await Prisma.middlemanCase.findUnique({
                where: { id: caseId },
            });
            if (!caseRecord) {
                throw new Error("Protected deal not found.");
            }
            // A stale checkout paid after the deal closed or entered a dispute
            // must NOT re-stamp the case (it would corrupt the archive or
            // silently re-arm auto-release). Record the payment, alert ops,
            // and leave the case untouched.
            const dealStage = getDealStage(caseRecord);
            const paymentNow = String(caseRecord.paymentStatus ?? "")
                .trim()
                .toUpperCase();
            const dealClosedOrDisputed =
                isDealTerminalStage(dealStage) ||
                paymentNow === "DISPUTED" ||
                paymentNow === "REFUNDED";
            if (dealClosedOrDisputed) {
                logError(
                    "Stripe payment arrived for a closed/disputed protected deal, case left untouched",
                    { sessionId: session.id, caseId, dealStage, paymentNow }
                );
                await sendStaffLog(
                    "ops",
                    componentsV2Payload({
                        title: "Stripe payment on closed protected deal",
                        text: [
                            `Case: ${caseId}`,
                            `Session: ${session.id}`,
                            `Amount: $${amountUsd ?? "?"}`,
                            "The deal is closed or disputed; the case was not modified. Manual review needed (likely refund).",
                        ].join("\n"),
                        accentColor: 0xff6b6b,
                    })
                ).catch(() => null);
            } else if (dealStage && caseRecord.fundedAt) {
                // Already funded: a stale second checkout must not re-stamp
                // the case or overwrite the secured amounts. Record + alert.
                logError(
                    "Stripe payment arrived for an already-funded protected deal, case left untouched",
                    { sessionId: session.id, caseId }
                );
                await sendStaffLog(
                    "ops",
                    componentsV2Payload({
                        title: "Duplicate Stripe payment on protected deal",
                        text: [
                            `Case: ${caseId}`,
                            `Session: ${session.id}`,
                            `Amount: $${amountUsd ?? "?"}`,
                            "The deal was already funded; the case was not modified. Manual review needed (likely refund).",
                        ].join("\n"),
                        accentColor: 0xff6b6b,
                    })
                ).catch(() => null);
            } else {
                await Prisma.middlemanCase.update({
                    where: { id: caseId },
                    data: {
                        paymentMethod: "Stripe",
                        paymentStatus: "COMPLETED",
                        paymentReference:
                            typeof session.payment_intent === "string"
                                ? session.payment_intent
                                : session.id,
                        // Deal cases keep the agreed BASE budget (the client
                        // paid base + fee); legacy cases record the total.
                        paymentAmountUsd: dealStage
                            ? caseRecord.paymentAmountUsd ?? amountUsd ?? null
                            : amountUsd ?? caseRecord.paymentAmountUsd ?? null,
                    },
                });
                if (dealStage) {
                    // Stamps fundedAt (the only funded marker the release
                    // sweep trusts) and advances AGREEMENT -> WORKING.
                    await markDealFunded(caseRecord, amountUsd ?? null).catch(
                        (error) => logError("Failed to mark deal funded", error)
                    );
                }
            }
            const linkedPostMessage = caseRecord.linkedPostId
                ? null
                : await Prisma.middlemanMessage.findFirst({
                      where: {
                          caseId,
                          content: { contains: "Linked from listing:" },
                      },
                      orderBy: { createdAt: "asc" },
                      select: { content: true },
                  });
            const linkedPostId =
                caseRecord.linkedPostId ??
                linkedPostMessage?.content.match(/\(([A-Za-z0-9_-]{6,})\)/)?.[1] ??
                null;
            // Deal-flow cases emit DEAL_COMPLETED at real completion instead;
            // the fulfillment-time signal remains for legacy cases.
            if (linkedPostId && !dealStage && !dealClosedOrDisputed) {
                await recordMarketplaceSignal({
                    postId: linkedPostId,
                    signalType: "DEAL_COMPLETED",
                    actorId: userId,
                    metadata: {
                        caseId,
                        sessionId: session.id,
                        amountUsd,
                    },
                }).catch((error) =>
                    logError("Failed to record deal-completed signal", error)
                );
                await recordMarketplaceSignal({
                    postId: linkedPostId,
                    signalType: "REWARD_SHOWN",
                    actorId: userId,
                    metadata: {
                        caseId,
                        sessionId: session.id,
                        reward: "deal_completed",
                        source: "stripe_fulfillment",
                    },
                }).catch((error) =>
                    logError("Failed to record reward-shown signal", error)
                );
            }
            logInfo("Stripe fulfillment middleman updated", {
                sessionId: session.id,
                caseId,
                userId,
                amountUsd,
            });
        } else if (resolvedType === "promoted_game") {
            const promotionId =
                typeof metadata.promotionId === "string" ? metadata.promotionId : null;
            if (!promotionId) {
                throw new Error("Stripe promotion payment missing promotion ID.");
            }
            // The tier the buyer actually paid for. This used to be hardcoded to
            // 30 days, so someone on the $5/day tier was told their placement
            // ran for a month. The invoice webhook later corrects `expiresAt`
            // from the real billing period; this is the value the buyer sees in
            // the seconds after checkout, so it has to be right on its own.
            const paidTier = resolvePromotionTier(metadata.tier);
            const expiresAt = new Date(
                Date.now() + paidTier.days * 24 * 60 * 60 * 1000,
            );
            await Prisma.gamePromotion.update({
                where: { id: promotionId },
                data: {
                    status: "ACTIVE",
                    activatedAt: new Date(),
                    expiresAt,
                    stripeSubscriptionId:
                        typeof session.subscription === "string"
                            ? session.subscription
                            : undefined,
                    stripeCustomerId:
                        typeof session.customer === "string" ? session.customer : undefined,
                },
            });
            logInfo("Stripe fulfillment promoted game activated", {
                sessionId: session.id,
                promotionId,
                userId,
                tier: paidTier.key,
            });
        } else if (resolvedType === "paywall") {
            logInfo("Stripe fulfillment paywall payment recorded", {
                sessionId: session.id,
                userId,
                amountUsd,
            });
        } else if (resolvedType === "portfolio_importer_subscription") {
            const portfolioId =
                typeof metadata.portfolioId === "string"
                    ? metadata.portfolioId
                    : null;
            if (!portfolioId) {
                throw new Error("Portfolio importer payment missing portfolio ID.");
            }

            const publishResult = await Prisma.portfolio.updateMany({
                where: {
                    id: portfolioId,
                    discordId: userId,
                    status: "Approved",
                },
                data: {
                    isPublic: true,
                    publishedAt: new Date(),
                },
            });

            if (!publishResult.count) {
                throw new Error(
                    "Portfolio importer payment could not publish portfolio."
                );
            }

            logInfo("Stripe fulfillment importer portfolio published", {
                sessionId: session.id,
                userId,
                portfolioId,
            });
        } else if (resolvedType === "project_credits") {
            const projectId =
                typeof metadata.projectId === "string"
                    ? metadata.projectId.trim()
                    : "";
            const creditAmountUsd =
                parsePositiveInt(metadata.amountUsd) ??
                (typeof amountUsd === "number" && amountUsd > 0
                    ? Math.round(amountUsd)
                    : null);
            if (!projectId || !creditAmountUsd) {
                throw new Error(
                    "Project credits payment missing projectId or amountUsd.",
                );
            }
            const nextCredits = await creditGameProjectBalance(
                userId,
                projectId,
                creditAmountUsd,
            );
            logInfo("Stripe fulfillment project credits added", {
                sessionId: session.id,
                userId,
                projectId,
                creditAmountUsd,
                nextCredits,
            });
        }

        const completedTransaction = await Prisma.paymentTransaction.update({
            where: { id: transaction.id },
            data: { status: "completed" },
        });
        const growthFeature = growthFeatureForPaymentType(resolvedType);
        void recordGrowthEvent({
            userId,
            type: "REVENUE",
            feature: growthFeature,
            revenueFeature: growthFeature,
            action: `stripe_${resolvedType ?? "payment"}_completed`,
            valueUsd: completedTransaction.amountUsd ?? amountUsd ?? null,
            currency: "USD",
            metadata: {
                transactionId: completedTransaction.id,
                providerId,
                stripeSessionId: session.id,
                type: resolvedType,
            },
        }).catch((error) => {
            logError("Failed to record VinGrowth Stripe revenue", error);
        });
    } catch (error) {
        logError("Stripe fulfillment error", error, {
            sessionId: session.id,
            userId,
            type: resolvedType,
        });
        await Prisma.paymentTransaction.update({
            where: { id: transaction.id },
            data: { status: "failed" },
        });
        return { status: "failed", transactionId: transaction.id, reason: "fulfillment_failed" };
    }

    return { status: "completed", transactionId: transaction.id };
};
