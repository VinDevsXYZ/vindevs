import type { Request } from "express";
import { retrieveStripeCheckoutSession } from "./stripe";
import { fulfillStripeCheckoutSession } from "./stripeFulfillment";
import { logError, logInfo, logWarn } from "@/utils/logger";

/**
 * Server-side confirmation for a Stripe return redirect.
 *
 * A redirect back to the success URL is NOT payment proof: anyone can type the
 * URL. Every path here re-retrieves the session from Stripe and fulfills only
 * on Stripe's own `payment_status`. Fulfillment itself is idempotent
 * (`PaymentTransaction.providerId` is unique), so a refresh, a double click or
 * a webhook arriving at the same time cannot double-credit.
 *
 * This exists because the webhook is not the only delivery guarantee: when the
 * endpoint is missing, misconfigured, or replaying late, the return page is the
 * difference between a collected payment and a funded case.
 */

export type StripeReturnOutcome =
    | { status: "none" }
    | { status: "funded"; sessionId: string }
    | { status: "processing"; sessionId: string }
    | { status: "unpaid"; sessionId: string }
    | { status: "error"; sessionId: string | null; reason: string };

// Stripe Checkout Session ids are `cs_test_…` / `cs_live_…`.
const SESSION_ID_PATTERN = /^cs_[A-Za-z0-9_]{8,}$/;

const asSessionId = (value: unknown): string | null => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return SESSION_ID_PATTERN.test(trimmed) ? trimmed : null;
};

/**
 * The session id to confirm for this request, if any.
 *
 * Preference order: the `session_id` Stripe substitutes into the success URL,
 * then the session id the case recorded when the checkout was generated (so a
 * buyer who lands on `?payment=success` without the parameter, or who simply
 * reopens the case, still gets confirmed).
 */
/**
 * Takes the parsed query rather than the request, so the view loaders can call
 * it: they are deliberately request-free (src/views/_types.ts) and this is the
 * one read path that confirms a payment, which must not quietly stop happening
 * on the rebuilt surface.
 */
export type StripeReturnQuery = {
    session_id?: unknown;
    payment?: unknown;
};

export const readReturnSessionId = (
    query: StripeReturnQuery | undefined,
    storedReference?: string | null
): string | null => {
    const fromQuery = asSessionId(query?.session_id);
    if (fromQuery) return fromQuery;
    const paymentFlag = typeof query?.payment === "string" ? query.payment : "";
    if (paymentFlag === "success") return asSessionId(storedReference);
    return null;
};

export type StoredCheckoutInspection =
    | { outcome: "none" }
    | {
          outcome: "already_paid";
          sessionId: string;
          fulfillment: "completed" | "ignored" | "failed";
      }
    | { outcome: "reusable"; sessionId: string; url: string };

/**
 * Ask Stripe what actually happened to the last checkout generated for a case,
 * before generating another one.
 *
 * The failure this prevents is specific and has already cost real money: when
 * fulfillment does not run, a paid case still reads "awaiting payment", so the
 * obvious operator action is to issue a fresh payment link, and the buyer pays
 * a second time. Stripe, not local state, is the authority on whether a case
 * has been paid.
 *
 * Returns `none` when the caller should go ahead and create a new session.
 */
export const inspectStoredCaseCheckout = async ({
    storedReference,
    expectedTotalUsd,
}: {
    storedReference: unknown;
    expectedTotalUsd: number;
}): Promise<StoredCheckoutInspection> => {
    const sessionId = asSessionId(storedReference);
    if (!sessionId) return { outcome: "none" };

    try {
        const existing = await retrieveStripeCheckoutSession(sessionId);
        const paid =
            existing.payment_status === "paid" ||
            existing.payment_status === "no_payment_required";

        if (paid) {
            // Settle the money already taken instead of asking for it again.
            const result = await fulfillStripeCheckoutSession(existing);
            return {
                outcome: "already_paid",
                sessionId: existing.id,
                fulfillment: result.status,
            };
        }

        // Only reuse a still-open session priced at the amount being requested;
        // reusing a stale link would charge a superseded amount.
        const expectedCents = Math.max(50, Math.round(expectedTotalUsd * 100));
        const sameAmount =
            typeof existing.amount_total === "number" &&
            existing.amount_total === expectedCents;
        if (existing.status === "open" && existing.url && sameAmount) {
            return {
                outcome: "reusable",
                sessionId: existing.id,
                url: existing.url,
            };
        }
        return { outcome: "none" };
    } catch (error) {
        // Stripe unreachable, or a reference from another account/mode. Let the
        // caller create a fresh session rather than blocking a real payment.
        logWarn("Could not inspect stored Stripe session for case", {
            sessionId,
            error: error instanceof Error ? error.message : String(error),
        });
        return { outcome: "none" };
    }
};

type CaseParticipants = {
    id: string;
    clientId?: string | null;
    developerId?: string | null;
    requesterId?: string | null;
    assignedMiddlemanId?: string | null;
    paymentReference?: string | null;
};

/**
 * Confirm a protected-deal checkout on the case page.
 *
 * Returns `none` when there is nothing to confirm so the caller can render
 * normally. Never throws: a Stripe outage must not take the case page down.
 */
export const confirmStripeReturnForCase = async ({
    query,
    caseRecord,
    viewerId,
}: {
    query: StripeReturnQuery | undefined;
    caseRecord: CaseParticipants;
    viewerId: string;
}): Promise<StripeReturnOutcome> => {
    const sessionId = readReturnSessionId(query, caseRecord.paymentReference);
    if (!sessionId) return { status: "none" };

    // Only a participant may trigger a confirmation for this case. This is an
    // authorization check, not a payment check, the payment itself is still
    // verified against Stripe below.
    const participants = new Set(
        [
            caseRecord.clientId,
            caseRecord.developerId,
            caseRecord.requesterId,
            caseRecord.assignedMiddlemanId,
        ].filter((id): id is string => typeof id === "string" && id.length > 0)
    );
    if (!participants.has(viewerId)) {
        return { status: "none" };
    }

    try {
        const stripeSession = await retrieveStripeCheckoutSession(sessionId);
        const metadataCaseId =
            typeof stripeSession.metadata?.caseId === "string"
                ? stripeSession.metadata.caseId
                : null;

        // Refuse to fulfill a session that belongs to a different case. Without
        // this, a valid session id from case A pasted onto case B would fund the
        // wrong case.
        if (metadataCaseId && metadataCaseId !== caseRecord.id) {
            logWarn("Stripe return session does not belong to this case", {
                sessionId,
                caseId: caseRecord.id,
                sessionCaseId: metadataCaseId,
            });
            return {
                status: "error",
                sessionId,
                reason: "case_mismatch",
            };
        }

        const paymentStatus = stripeSession.payment_status ?? "unpaid";
        if (paymentStatus !== "paid" && paymentStatus !== "no_payment_required") {
            return { status: "unpaid", sessionId };
        }

        const result = await fulfillStripeCheckoutSession(stripeSession);
        if (result.status === "completed") {
            logInfo("Stripe return confirmed protected deal", {
                sessionId,
                caseId: caseRecord.id,
                reason: result.reason ?? "fulfilled",
            });
            return { status: "funded", sessionId };
        }
        if (result.status === "ignored") {
            // Another delivery holds the fulfillment lock, or Stripe reports the
            // session as not yet payable. Either way it is in flight, not failed.
            return { status: "processing", sessionId };
        }
        logError("Stripe return fulfillment failed", undefined, {
            sessionId,
            caseId: caseRecord.id,
            reason: result.reason,
        });
        return {
            status: "error",
            sessionId,
            reason: result.reason ?? "fulfillment_failed",
        };
    } catch (error) {
        logError("Stripe return confirmation error", error, {
            sessionId,
            caseId: caseRecord.id,
        });
        return { status: "error", sessionId, reason: "stripe_unavailable" };
    }
};

/**
 * Confirm an organization plan checkout when the buyer lands back on the org's
 * billing page.
 *
 * Deliberately server-side. Every non-case paid flow in this codebase confirms
 * from browser JavaScript, and that is precisely the shape that let a paid case
 * keep reading "awaiting payment" until a second link was issued and the same
 * buyer was charged twice. The plan must be activated by the server that can
 * actually verify it with Stripe.
 *
 * Never throws: a Stripe outage must leave the billing page renderable.
 */
export const confirmStripeReturnForOrg = async ({
    query,
    orgId,
    viewerCanManageBilling,
}: {
    query: StripeReturnQuery | undefined;
    orgId: string;
    /** Resolved by the caller via requireOrgPermission("org.billing"). */
    viewerCanManageBilling: boolean;
}): Promise<StripeReturnOutcome> => {
    const sessionId = readReturnSessionId(query);
    if (!sessionId) return { status: "none" };
    if (!viewerCanManageBilling) return { status: "none" };

    try {
        const stripeSession = await retrieveStripeCheckoutSession(sessionId);
        const metadataOrgId =
            typeof stripeSession.metadata?.orgId === "string"
                ? stripeSession.metadata.orgId
                : null;

        // Refuse a session belonging to a different organization. Without this,
        // a valid session id from org A pasted onto org B's billing page would
        // upgrade the wrong organization, the org-shaped twin of the case
        // mismatch guarded above.
        if (metadataOrgId && metadataOrgId !== orgId) {
            logWarn("Stripe return session does not belong to this organization", {
                sessionId,
                orgId,
                sessionOrgId: metadataOrgId,
            });
            return { status: "error", sessionId, reason: "org_mismatch" };
        }
        // A session with no org at all is not an org plan; refuse rather than
        // letting some other product's session activate a plan.
        if (!metadataOrgId) {
            return { status: "error", sessionId, reason: "org_mismatch" };
        }

        const paymentStatus = stripeSession.payment_status ?? "unpaid";
        if (paymentStatus !== "paid" && paymentStatus !== "no_payment_required") {
            return { status: "unpaid", sessionId };
        }

        const result = await fulfillStripeCheckoutSession(stripeSession);
        if (result.status === "completed") {
            logInfo("Stripe return confirmed organization plan", {
                sessionId,
                orgId,
                reason: result.reason ?? "fulfilled",
            });
            return { status: "funded", sessionId };
        }
        if (result.status === "ignored") {
            return { status: "processing", sessionId };
        }
        logError("Stripe return org plan fulfillment failed", undefined, {
            sessionId,
            orgId,
            reason: result.reason,
        });
        return {
            status: "error",
            sessionId,
            reason: result.reason ?? "fulfillment_failed",
        };
    } catch (error) {
        logError("Stripe return org confirmation error", error, {
            sessionId,
            orgId,
        });
        return { status: "error", sessionId, reason: "stripe_unavailable" };
    }
};
