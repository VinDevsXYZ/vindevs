import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { getStripePackById } from "@/services/Payments/catalog";
import { createStripeCheckoutSession } from "@/services/Payments/stripe";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const packId =
        typeof req.body?.packId === "string" ? req.body.packId.trim() : "";

    if (!packId) {
        return res.status(400).json({
            success: false,
            error: "Missing packId.",
        });
    }

    const pack = getStripePackById(packId);
    if (!pack) {
        return res.status(404).json({
            success: false,
            error: "Pack not found.",
        });
    }

    try {
        const stripeSession = await createStripeCheckoutSession(
            session.user.id,
            pack
        );
        return res.json({
            success: true,
            url: stripeSession.url,
            sessionId: stripeSession.id,
        });
    } catch (error: any) {
        console.error("Failed to create Stripe checkout session:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Unable to create Stripe checkout session.",
        });
    }
}
