import type { Request, Response } from "express";
import Configuration from "@/Configuration";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import {
    OrgPermissionError,
    requireOrgPermission,
} from "@/services/OrganizationService/permissions";
import { getOrgPlanPackFor } from "@/services/Payments/catalog";
import { resolveOrgPlanRate } from "@/services/OrganizationService/entitlements";
import { createStripeOrgPlanCheckoutSession } from "@/services/Payments/stripe";
import { assertOfferSellable } from "@/services/Payments/offerAvailability";
import { logError } from "@/utils/logger";

/**
 * Start checkout for an organization plan term.
 *
 * Three things are decided server-side and never taken from the request: which
 * organization is being upgraded (the route parameter, checked against the
 * caller's `org.billing` permission), the price (resolved from the catalog by
 * pack id, never from a submitted amount), and whether the offer may be sold at
 * all.
 */
export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");

    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    if (!verifySessionMutationRequest(req, session.id)) {
        return res.status(403).json({ success: false, error: "Invalid request." });
    }

    // Never .trim(), VinDB ids may legitimately contain spaces.
    const orgId = String(req.params.orgId ?? "");
    if (!orgId) {
        return res
            .status(400)
            .json({ success: false, error: "Missing organization." });
    }

    let org;
    try {
        ({ org } = await requireOrgPermission(session, orgId, "org.billing"));
    } catch (error) {
        if (error instanceof OrgPermissionError) {
            const status =
                error.reason === "not-found"
                    ? 404
                    : error.reason === "no-session"
                      ? 401
                      : 403;
            return res.status(status).json({ success: false, error: error.message });
        }
        throw error;
    }

    if (org.status === "archived") {
        return res.status(409).json({
            success: false,
            error: "This organization is archived. Restore it before buying a plan.",
        });
    }

    // Refuse to take money for something that cannot yet be delivered. This is
    // the repo's established mechanism for "checkout works, the rest does not".
    const paused = assertOfferSellable("org_plan");
    if (paused) return res.status(paused.status).json(paused.body);

    // The rate is resolved here, from the owner's existing organizations. It is
    // deliberately NOT taken from the request: a client that could name its own
    // pack would always name the cheaper one.
    const appliesTo = await resolveOrgPlanRate({
        ownerUserId: org.ownerUserId,
        orgId: org.id,
    });
    const pack = getOrgPlanPackFor(appliesTo);
    if (!pack) {
        return res.status(404).json({ success: false, error: "Plan not found." });
    }

    const baseUrl = Configuration.webApp.baseUrl.replace(/\/$/, "");
    const billingUrl = `${baseUrl}/organizations/${encodeURIComponent(org.slug)}/billing`;

    try {
        const checkout = await createStripeOrgPlanCheckoutSession({
            userId: session.user.id,
            orgId: org.id,
            orgName: org.name,
            pack,
            // The return lands on the org's own billing page, which confirms the
            // payment server-side rather than trusting the redirect.
            successUrl: `${billingUrl}?payment=success`,
            cancelUrl: `${billingUrl}?payment=cancel`,
        });
        return res.json({ success: true, url: checkout.url, sessionId: checkout.id });
    } catch (error) {
        logError("Failed to create organization plan checkout session", error, {
            orgId: org.id,
            packId: pack.id,
        });
        return res.status(500).json({
            success: false,
            error: "Could not start checkout. Try again in a moment.",
        });
    }
}
