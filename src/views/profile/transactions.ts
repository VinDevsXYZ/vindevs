// View model for /profile/transactions — payments, purchases, sales and the
// payout gate.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// PAYOUT ELIGIBILITY IS MONEY POLICY, SO IT IS DECIDED HERE AND ONCE. Four
// independent conditions have to hold, and each exists for its own reason:
//
//   balance >= MIN_PAYOUT_USD   a payout smaller than this costs more to
//                               process than it moves
//   no pending request          one request at a time, or the same balance
//                               could be claimed twice
//   no open disputes            money under dispute is not the seller's yet
//   no dispute in seven days    a dispute settled yesterday can reopen
//
// `payoutBlocker` names which one stopped it, in precedence order, so the
// surface can say WHY rather than greying out a button. A page that recomputed
// any of this from the raw rows would eventually disagree with the API that
// enforces it, and the disagreement would be about money.
//
// `totalPaymentsUsd` counts COMPLETED payments only. A pending or failed
// charge is not money that moved, and summing it would overstate what someone
// has spent.

import Configuration from "@/Configuration";
import { Prisma } from "@/utils/prisma";
import type { ViewLoader, ViewResult } from "../_types";

/** Below this a payout costs more to process than it moves. */
export const MIN_PAYOUT_USD = 10;

// The row types are taken from the queries themselves rather than from the
// bare model, so the `include`d relations are part of the type. A purchase
// carries its seller and a sale carries its buyer — the same table read from
// the two sides of the trade, and the surface shows the other party each time.
const purchasesFor = (buyerId: string) =>
    Prisma.assetPurchase.findMany({
        where: { buyerId },
        include: { listing: true, seller: true },
        orderBy: { createdAt: "desc" },
        take: 50,
    });
const salesFor = (sellerId: string) =>
    Prisma.assetPurchase.findMany({
        where: { sellerId },
        include: { listing: true, buyer: true },
        orderBy: { createdAt: "desc" },
        take: 50,
    });

type PaymentRow = Awaited<
    ReturnType<typeof Prisma.paymentTransaction.findMany>
>[number];
type PurchaseRow = Awaited<ReturnType<typeof purchasesFor>>[number];
type SaleRow = Awaited<ReturnType<typeof salesFor>>[number];
type PayoutRequest = Awaited<
    ReturnType<typeof Prisma.assetPayoutRequest.findFirst>
>;

/** Which condition stopped the payout, in the order the surface reports them. */
export type PayoutBlocker =
    | "pending-request"
    | "open-dispute"
    | "recent-dispute"
    | "below-minimum"
    | null;

export type ProfileTransactionsViewData = {
    payments: PaymentRow[];
    purchases: PurchaseRow[];
    sales: SaleRow[];
    /** Completed payments only. */
    totalPaymentsUsd: number;
    totalPurchaseUsd: number;
    totalSalesUsd: number;
    assetBalanceUsd: number;
    minPayoutUsd: number;
    /** Empty string when no Roblox account is linked. */
    linkedRobloxId: string;
    pendingPayout: PayoutRequest;
    pendingPayoutMethod: string;
    /** Sales currently disputed. Any at all locks payouts. */
    disputeCount: number;
    /** A dispute touched in the last seven days, even if now resolved. */
    hasRecentDispute: boolean;
    payoutGroupId: string;
    payoutGroupUrl: string;
    payoutEligible: boolean;
    robuxPayoutEligible: boolean;
    /** null when nothing is blocking. */
    payoutBlocker: PayoutBlocker;
};

export const load: ViewLoader<ProfileTransactionsViewData> = async (
    ctx,
): Promise<ViewResult<ProfileTransactionsViewData>> => {
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: "/login/start?next=/profile/transactions",
        };
    }
    const userId = ctx.session.user.id;
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [
        payments,
        purchases,
        sales,
        profile,
        pendingPayout,
        disputeCount,
        recentDispute,
    ] = await Promise.all([
        Prisma.paymentTransaction
            .findMany({
                where: { userId },
                orderBy: { createdAt: "desc" },
                take: 50,
            })
            .catch(() => [] as PaymentRow[]),
        purchasesFor(userId).catch(() => [] as PurchaseRow[]),
        salesFor(userId).catch(() => [] as SaleRow[]),
        Prisma.userProfile.findUnique({
            where: { discordId: userId },
            select: { assetBalanceUsd: true, robloxId: true },
        }),
        Prisma.assetPayoutRequest.findFirst({
            where: { sellerId: userId, status: "PENDING" },
            orderBy: { requestedAt: "desc" },
        }),
        Prisma.assetPurchase.count({
            where: { sellerId: userId, status: "DISPUTED" },
        }),
        Prisma.assetPurchase.findFirst({
            where: {
                sellerId: userId,
                disputeTicketId: { not: null },
                updatedAt: { gt: sevenDaysAgo },
            },
            select: { id: true },
        }),
    ]);

    const assetBalanceUsd = profile?.assetBalanceUsd ?? 0;
    const linkedRobloxId =
        typeof profile?.robloxId === "string" ? profile.robloxId.trim() : "";

    const payoutGroupId = String(
        Configuration.thirdParty.robuxPayments.payoutGroupId ?? "",
    ).trim();
    const payoutGroupUrlRaw = String(
        Configuration.thirdParty.robuxPayments.payoutGroupUrl ?? "",
    ).trim();

    const hasRecentDispute = Boolean(recentDispute);
    const payoutEligible =
        assetBalanceUsd >= MIN_PAYOUT_USD &&
        !pendingPayout &&
        disputeCount === 0 &&
        !hasRecentDispute;

    // Precedence matters: a pending request is reported even when the balance
    // has since dropped below the minimum, because that is the fact the seller
    // needs — their money is already in flight.
    const payoutBlocker: PayoutBlocker = pendingPayout
        ? "pending-request"
        : disputeCount > 0
          ? "open-dispute"
          : hasRecentDispute
            ? "recent-dispute"
            : assetBalanceUsd < MIN_PAYOUT_USD
              ? "below-minimum"
              : null;

    return {
        kind: "view",
        envelope: {
            shell: {
                // Profile carries its own section nav and tab bar; the
                // marketing footer repeated the header's destinations a third
                // time.
                chrome: "app",
                title: "Past transactions",
                navActive: "/profile",
                sessionUser: ctx.sessionUser,
                showStaffNav: Boolean(ctx.sessionUser?.staffGuilds?.length),
            },
            data: {
                payments,
                purchases,
                sales,
                totalPaymentsUsd: payments.reduce((sum, payment) => {
                    if (payment.status !== "completed") return sum;
                    if (typeof payment.amountUsd !== "number") return sum;
                    return sum + payment.amountUsd;
                }, 0),
                totalPurchaseUsd: purchases.reduce(
                    (sum, purchase) =>
                        typeof purchase.amountUsd === "number"
                            ? sum + purchase.amountUsd
                            : sum,
                    0,
                ),
                totalSalesUsd: sales.reduce(
                    (sum, sale) =>
                        typeof sale.amountUsd === "number"
                            ? sum + sale.amountUsd
                            : sum,
                    0,
                ),
                assetBalanceUsd,
                minPayoutUsd: MIN_PAYOUT_USD,
                linkedRobloxId,
                pendingPayout,
                pendingPayoutMethod: pendingPayout?.payoutMethod ?? "USD",
                disputeCount,
                hasRecentDispute,
                payoutGroupId,
                payoutGroupUrl:
                    payoutGroupUrlRaw.length > 0
                        ? payoutGroupUrlRaw
                        : payoutGroupId
                          ? `https://www.roblox.com/communities/${encodeURIComponent(
                                payoutGroupId,
                            )}`
                          : "",
                payoutEligible,
                // Robux payout needs everything USD payout needs, plus a
                // linked account to pay and a group to pay from.
                robuxPayoutEligible:
                    payoutEligible &&
                    linkedRobloxId.length > 0 &&
                    payoutGroupId.length > 0,
                payoutBlocker,
            },
        },
    };
};

export default load;
