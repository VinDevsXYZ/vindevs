import type { Request, Response } from "express";
import type Stripe from "stripe";
import { constructStripeEvent } from "@/services/Payments/stripe";
import { checkStripeConfigHealth } from "@/services/Payments/configHealth";
import { recordStripeRefund } from "@/services/Payments/stripeRefunds";
import { freezeOrgPlanForDispute } from "@/services/Payments/orgPlanDisputes";
import { fulfillStripeCheckoutSession } from "@/services/Payments/stripeFulfillment";
import { Prisma } from "@/utils/prisma";
import { logError } from "@/utils/logger";

export async function POST(req: Request, res: Response) {
    const rawBody = (req as { rawBody?: Buffer }).rawBody;
    if (!rawBody || !Buffer.isBuffer(rawBody)) {
        return res.status(400).json({ received: false });
    }

    let event: Stripe.Event;
    try {
        event = constructStripeEvent(rawBody, req.headers["stripe-signature"]);
    } catch (error) {
        // Distinguish "this delivery was not genuine" from "this deployment can
        // never verify any delivery". The second is a configuration fault that
        // silently converts every payment into an unfulfilled order, so it must
        // not be logged as a routine signature mismatch.
        const configIssues = checkStripeConfigHealth().filter(
            (issue) => issue.key === "STRIPE_WEBHOOK_SECRET"
        );
        if (configIssues.length) {
            logError(
                "Stripe webhook rejected because STRIPE_WEBHOOK_SECRET is misconfigured, payments are being collected without fulfillment",
                error,
                { issues: configIssues }
            );
        } else {
            logError("Stripe webhook signature verification failed", error);
        }
        return res.status(400).json({ received: false });
    }

    if (
        event.type !== "checkout.session.completed" &&
        event.type !== "checkout.session.async_payment_succeeded" &&
        event.type !== "customer.subscription.updated" &&
        event.type !== "customer.subscription.deleted" &&
        event.type !== "invoice.paid" &&
        event.type !== "charge.refunded" &&
        event.type !== "charge.dispute.created"
    ) {
        return res.json({ received: true });
    }

    if (event.type === "charge.dispute.created") {
        // A disputed charge must not keep paying for features. Freeze the plan
        // and let staff decide, rather than leaving an organization on a paid
        // tier funded by money that is on its way back to the buyer.
        try {
            await freezeOrgPlanForDispute(event.data.object as Stripe.Dispute);
        } catch (error) {
            logError("Failed to record Stripe dispute", error, {
                eventId: event.id,
            });
            // 500 so Stripe retries: a dispute that leaves no trace is exactly
            // the class of silent failure this endpoint exists to prevent.
            return res.status(500).json({ received: false });
        }
        return res.json({ received: true });
    }

    if (event.type === "charge.refunded") {
        // Refunds issued from the Stripe dashboard used to leave no trace here
        // at all, the money went back and every report stayed gross. This
        // records the fact, dates the case, and flags the one genuinely
        // dangerous shape: a refund AFTER release, where the developer credit
        // was already granted out of money that just went back to the buyer.
        try {
            await recordStripeRefund(event.data.object as Stripe.Charge);
        } catch (error) {
            logError("Failed to record Stripe refund", error, {
                eventId: event.id,
            });
            // 500 so Stripe retries, a refund record is not optional.
            return res.status(500).json({ received: false });
        }
        return res.json({ received: true });
    }

    if (
        event.type === "customer.subscription.updated" ||
        event.type === "customer.subscription.deleted"
    ) {
        const subscription = event.data.object as Stripe.Subscription;
        const subscriptionMeta = subscription.metadata ?? {};
        const currentPeriodEnd = subscription.current_period_end
            ? new Date(subscription.current_period_end * 1000)
            : undefined;
        const cancelAt = subscription.cancel_at
            ? new Date(subscription.cancel_at * 1000)
            : undefined;
        let status: "ACTIVE" | "PAUSED" | "CANCELLED" | undefined;
        if (subscription.status === "active" || subscription.status === "trialing") {
            status = "ACTIVE";
        } else if (
            subscription.status === "past_due" ||
            subscription.status === "unpaid" ||
            subscription.status === "paused"
        ) {
            status = "PAUSED";
        } else if (
            subscription.status === "canceled" ||
            subscription.status === "incomplete_expired"
        ) {
            status = "CANCELLED";
        }

        if (subscriptionMeta.type === "portfolio_importer_subscription") {
            const portfolioId =
                typeof subscriptionMeta.portfolioId === "string"
                    ? subscriptionMeta.portfolioId
                    : null;
            const userId =
                typeof subscriptionMeta.userId === "string"
                    ? subscriptionMeta.userId
                    : null;

            if (portfolioId) {
                const shouldPublish = status === "ACTIVE";
                await Prisma.portfolio.updateMany({
                    where: {
                        id: portfolioId,
                        status: "Approved",
                        discordId: userId ?? undefined,
                    },
                    data: {
                        isPublic: shouldPublish,
                        publishedAt: shouldPublish ? new Date() : null,
                    },
                });
            }
        }

        const cancelledAt =
            status === "CANCELLED"
                ? new Date()
                : subscription.cancel_at_period_end
                ? cancelAt ?? currentPeriodEnd ?? new Date()
                : undefined;

        await Prisma.gamePromotion.updateMany({
            where: { stripeSubscriptionId: subscription.id },
            data: {
                status: status ?? undefined,
                cancelledAt,
                pausedAt: status === "PAUSED" ? new Date() : undefined,
                expiresAt: currentPeriodEnd ?? undefined,
            },
        });
        return res.json({ received: true });
    }

    if (event.type === "invoice.paid") {
        const invoice = event.data.object as Stripe.Invoice;
        const subscriptionId =
            typeof invoice.subscription === "string" ? invoice.subscription : null;
        if (subscriptionId) {
            const currentPeriodEnd = invoice.lines?.data?.[0]?.period?.end
                ? new Date(invoice.lines.data[0].period.end * 1000)
                : undefined;
            await Prisma.gamePromotion.updateMany({
                where: { stripeSubscriptionId: subscriptionId },
                data: {
                    status: "ACTIVE",
                    expiresAt: currentPeriodEnd ?? undefined,
                },
            });
        }
        return res.json({ received: true });
    }

    const session = event.data.object as Stripe.Checkout.Session;
    const result = await fulfillStripeCheckoutSession(session);
    if (result.status === "failed") {
        logError("Stripe webhook fulfillment failed", undefined, {
            reason: result.reason,
            sessionId: session.id,
        });
        return res.status(500).json({ received: false });
    }

    return res.json({ received: true });
}
