import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { cancelStripeSubscription } from "@/services/Payments/stripe";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { Prisma } from "@/utils/prisma";
import { logError } from "@/utils/logger";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Your session has expired. Sign in again and try cancelling.",
        });
    }

    const promotionId =
        typeof req.body?.promotionId === "string" ? req.body.promotionId.trim() : "";
    if (!promotionId) {
        return res.status(400).json({
            success: false,
            error: "We could not tell which promotion to cancel. Reload the page and try again.",
        });
    }

    const promotion = await Prisma.gamePromotion.findUnique({
        where: { id: promotionId },
    });
    if (!promotion) {
        return res.status(404).json({ success: false, error: "Promotion not found." });
    }

    if (promotion.ownerId !== session.user.id) {
        const isStaff = canManageVinDevsStaff(session.user.id);
        if (!isStaff) {
            return res.status(403).json({
                success: false,
                error: "You do not have access to cancel this promotion.",
            });
        }
    }

    if (!promotion.stripeSubscriptionId) {
        return res.status(400).json({
            success: false,
            error: "This promotion is not billed through a subscription, so there is nothing to cancel here. Contact staff if it is still running.",
        });
    }

    if (promotion.status === "CANCELLED" || promotion.status === "EXPIRED") {
        return res.status(409).json({
            success: false,
            error: "This promotion is already cancelled.",
        });
    }

    try {
        const subscription = await cancelStripeSubscription(
            promotion.stripeSubscriptionId
        );
        const cancelAt = subscription.cancel_at
            ? new Date(subscription.cancel_at * 1000)
            : null;
        const currentPeriodEnd = subscription.current_period_end
            ? new Date(subscription.current_period_end * 1000)
            : null;

        await Prisma.gamePromotion.update({
            where: { id: promotion.id },
            data: {
                cancelledAt: cancelAt ?? currentPeriodEnd ?? new Date(),
                expiresAt: currentPeriodEnd ?? undefined,
            },
        });

        return res.json({
            success: true,
            cancelAt: cancelAt ?? currentPeriodEnd,
        });
    } catch (error: unknown) {
        // Stripe's message can name the account, the key prefix or the
        // subscription's internal state. None of that belongs in a buyer's
        // browser; it goes to the platform logger instead.
        logError("Failed to cancel a promotion subscription", error, {
            promotionId: promotion.id,
            userId: session.user.id,
        });
        return res.status(500).json({
            success: false,
            error: "We could not cancel that promotion. It is still running and will be billed again, so try again shortly or contact staff.",
        });
    }
}
