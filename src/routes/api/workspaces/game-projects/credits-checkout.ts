import type { Request, Response } from "express";
import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { gameProjectForOwner } from "@/services/GameWorkspace";
import {
    createStripeProjectCreditsCheckoutSession,
    isStripeConfigured,
} from "@/services/Payments/stripe";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "private, no-store");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            ok: false,
            error: "Sign in to charge VinDevs Credits.",
        });
    }
    if (!verifySessionMutationRequest(req, session.id)) {
        return res.status(403).json({
            ok: false,
            error: "Refresh the page and try again.",
        });
    }

    const projectId =
        typeof req.body?.projectId === "string"
            ? req.body.projectId.trim()
            : "";
    const rawAmount = Number(req.body?.amountUsd);
    const amountUsd = Number.isFinite(rawAmount) ? Math.round(rawAmount) : 0;

    if (!projectId) {
        return res.status(400).json({ ok: false, error: "Select a project first." });
    }
    if (amountUsd < 10 || amountUsd > 25_000) {
        return res.status(400).json({
            ok: false,
            error: "Enter a credit top-up between $10 and $25,000 USD.",
        });
    }

    const project = await gameProjectForOwner(session.user.id, projectId);
    if (!project) {
        return res.status(404).json({ ok: false, error: "Game project not found." });
    }

    if (!isStripeConfigured()) {
        return res.status(503).json({
            ok: false,
            error: "Live Stripe payment processing is not configured on this server yet. Real payments are required to charge VinDevs Credits.",
        });
    }

    try {
        const stripeSession = await createStripeProjectCreditsCheckoutSession({
            userId: session.user.id,
            projectId: project.id,
            projectName: project.name,
            amountUsd,
        });
        return res.json({
            ok: true,
            url: stripeSession.url,
            sessionId: stripeSession.id,
        });
    } catch (error: unknown) {
        const message =
            error instanceof Error
                ? error.message
                : "Could not start live payment checkout.";
        return res.status(500).json({ ok: false, error: message });
    }
}
