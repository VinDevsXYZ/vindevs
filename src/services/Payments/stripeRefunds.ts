import type Stripe from "stripe";
import { Prisma } from "@/utils/prisma";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { componentsV2Payload } from "@/utils/discordComponentsV2";
import { recordGrowthEvent } from "@/community/telemetry";
import { logError, logInfo } from "@/utils/logger";

/**
 * Records a refund Stripe reports via `charge.refunded`.
 *
 * Refunds are issued by a human in the Stripe dashboard, nothing in this
 * codebase moves money out, deliberately. What this does is make the refund
 * exist HERE: a dated PaymentRefund row with the provider's refund id, the
 * case stamped `refundedAt`, and an ops alert when the refund contradicts
 * already-released money.
 */

const round2 = (value: number) => Number(value.toFixed(2));

const findCaseForCharge = async (charge: Stripe.Charge) => {
    const paymentIntentId =
        typeof charge.payment_intent === "string" ? charge.payment_intent : null;
    if (!paymentIntentId) return null;

    // Protected deals store the payment intent (or the session id) in
    // paymentReference at fulfillment time.
    const direct = await Prisma.middlemanCase.findFirst({
        where: { paymentReference: paymentIntentId },
    });
    if (direct) return direct;

    // Fall back through the ledger row's stored metadata.
    const transactions = await Prisma.paymentTransaction.findMany({
        where: { provider: "stripe", type: "middleman" },
        orderBy: { createdAt: "desc" },
        take: 200,
    });
    for (const transaction of transactions) {
        const meta = (transaction.metadata ?? {}) as Record<string, unknown>;
        if (meta.paymentIntentId === paymentIntentId) {
            const caseId = typeof meta.caseId === "string" ? meta.caseId : null;
            if (caseId) {
                return Prisma.middlemanCase.findUnique({ where: { id: caseId } });
            }
        }
    }
    return null;
};

export const recordStripeRefund = async (charge: Stripe.Charge) => {
    const refunds = charge.refunds?.data ?? [];
    const paymentIntentId =
        typeof charge.payment_intent === "string" ? charge.payment_intent : null;

    const caseRecord = await findCaseForCharge(charge);

    for (const refund of refunds) {
        const amountUsd = round2((refund.amount ?? 0) / 100);
        if (amountUsd <= 0) continue;

        // A RECORDED row for this case (from a dispute decision) is completed
        // in place; otherwise a fresh row is created. providerRefundId is
        // unique, so a webhook retry cannot double-record.
        const existing = await Prisma.paymentRefund.findUnique({
            where: { providerRefundId: refund.id },
        });
        if (existing) continue;

        const recorded = caseRecord
            ? await Prisma.paymentRefund.findFirst({
                  where: { caseId: caseRecord.id, status: "RECORDED" },
                  orderBy: { createdAt: "desc" },
              })
            : null;

        // A refund that lands after release means the developer was already
        // credited out of money that has now gone back to the buyer.
        const clawbackRequired = Boolean(
            caseRecord &&
                String(caseRecord.paymentStatus ?? "").toUpperCase() ===
                    "RELEASED"
        );

        if (recorded) {
            await Prisma.paymentRefund.update({
                where: { id: recorded.id },
                data: {
                    providerRefundId: refund.id,
                    paymentIntentId: paymentIntentId ?? recorded.paymentIntentId,
                    status: "COMPLETED",
                    clawbackRequired: clawbackRequired || recorded.clawbackRequired,
                },
            });
        } else {
            await Prisma.paymentRefund.create({
                data: {
                    provider: "stripe",
                    providerRefundId: refund.id,
                    paymentIntentId,
                    caseId: caseRecord?.id ?? null,
                    amountUsd,
                    reason:
                        typeof refund.reason === "string" ? refund.reason : null,
                    status: "COMPLETED",
                    initiatedBy: "stripe_webhook",
                    clawbackRequired,
                },
            });
        }

        if (caseRecord && !caseRecord.refundedAt && charge.refunded) {
            await Prisma.middlemanCase.update({
                where: { id: caseRecord.id },
                data: { refundedAt: new Date() },
            });
        }

        void recordGrowthEvent({
            userId: caseRecord?.clientId ?? null,
            type: "REVENUE",
            feature: "MIDDLEMAN",
            revenueFeature: "MIDDLEMAN",
            action: "refund_completed",
            valueUsd: -amountUsd,
            currency: "USD",
            metadata: {
                caseId: caseRecord?.id ?? null,
                refundId: refund.id,
                clawbackRequired,
            },
        }).catch(() => null);

        logInfo("Stripe refund recorded", {
            refundId: refund.id,
            amountUsd,
            caseId: caseRecord?.id ?? null,
            clawbackRequired,
        });

        if (clawbackRequired) {
            await sendStaffLog(
                "ops",
                componentsV2Payload({
                    title: "Refund AFTER release, developer credit needs review",
                    text: [
                        `Case: ${caseRecord?.id ?? "unknown"}`,
                        `Refund: ${refund.id} ($${amountUsd.toFixed(2)})`,
                        "The deal was already released, so the developer's balance",
                        "was credited from money that has now been returned to the",
                        "buyer. Decide whether to claw back the credit, then mark",
                        "the refund's clawback as resolved.",
                    ].join("\n"),
                    accentColor: 0xff6b6b,
                })
            ).catch(() => null);
        }
    }
};

/** Unresolved refund-after-release exceptions, for the staff money queue. */
export const listOpenClawbacks = async () => {
    const rows = await Prisma.paymentRefund.findMany({
        where: { clawbackRequired: true },
        orderBy: { createdAt: "desc" },
        take: 100,
    });
    // clawbackResolvedAt cannot be filtered with { equals: null } on VinDB
    // (missing fields do not match null); filter in memory.
    return rows.filter((row) => !row.clawbackResolvedAt);
};
