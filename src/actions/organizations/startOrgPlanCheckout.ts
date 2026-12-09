// Start a Stripe checkout for an organization plan.
//
// Ported from the POST half of src/routes/organizations/[slug]/billing.ts in
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// Every refusal is a redirect back to the billing page with the reason on it,
// which is what the form did before: a 403 JSON body in the middle of a
// purchase is not an answer anyone can act on.

import Configuration from "@/Configuration";
import { resolveOrgPlanRate } from "@/services/OrganizationService/entitlements";
import { getOrgPlanPackFor } from "@/services/Payments/catalog";
import { assertOfferSellable } from "@/services/Payments/offerAvailability";
import { createStripeOrgPlanCheckoutSession } from "@/services/Payments/stripe";
import { logError } from "@/utils/logger";
import { evaluateOrgContext } from "@/utils/orgGuard";
import { handOff, invalid, reject, type Action } from "../_types";

export const startOrgPlanCheckout: Action = async (ctx) => {
    const slug = String(ctx.params.slug ?? "");
    const verdict = await evaluateOrgContext(ctx.session, slug);
    if (!verdict.ok) {
        // "anonymous" cannot happen: the surface resolved a session to build
        // this context.
        return verdict.reason === "anonymous"
            ? reject(401, "Not signed in.")
            : reject(verdict.status, verdict.message);
    }
    const { org, permissions, entitlements } = verdict.context;

    const billingUrl = `/organizations/${encodeURIComponent(
        org.slug,
    )}/billing`;
    const fail = (reason: string) => invalid(billingUrl, reason);

    if (!permissions.has("org.billing")) {
        return fail("You do not have permission to manage billing.");
    }
    if (entitlements.isArchived) {
        return fail(
            "This organization is archived. Restore it before buying a plan.",
        );
    }

    const paused = assertOfferSellable("org_plan");
    if (paused) return fail("Organization plans are not on sale yet.");

    // Resolved here, not submitted. The form carries no pack id precisely so
    // that the price cannot be chosen by whoever is posting it.
    const appliesTo = await resolveOrgPlanRate({
        ownerUserId: org.ownerUserId,
        orgId: org.id,
    });
    const pack = getOrgPlanPackFor(appliesTo);
    if (!pack) return fail("That plan is no longer available.");

    const baseUrl = Configuration.webApp.baseUrl.replace(/\/$/, "");
    try {
        const checkout = await createStripeOrgPlanCheckoutSession({
            userId: ctx.session.user.id,
            orgId: org.id,
            orgName: org.name,
            pack,
            successUrl: `${baseUrl}${billingUrl}?payment=success`,
            cancelUrl: `${baseUrl}${billingUrl}?payment=cancel`,
        });
        return handOff(checkout.url!, 303, { packId: pack.id });
    } catch (error) {
        logError("Failed to start organization plan checkout", error, {
            orgId: org.id,
            packId: pack.id,
        });
        return fail("Could not start checkout. Try again in a moment.");
    }
};
