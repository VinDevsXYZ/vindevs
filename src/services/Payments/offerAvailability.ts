import { logWarn } from "@/utils/logger";

/**
 * Which paid offers may currently be sold.
 *
 * Taking money for something the platform cannot deliver is not revenue, it is
 * a refund liability, a chargeback risk, and the fastest way to lose the trust a
 * marketplace runs on. An offer belongs here when its checkout works but its
 * fulfillment does not.
 *
 * Each pause is a statement about a specific missing mechanism, not a general
 * "disabled" flag, and each can be lifted with an environment variable once that
 * mechanism exists and has been proven with one real end-to-end paid test.
 */

export type PaidOffer =
    | "paywall"
    | "promoted_game"
    | "asset_purchase"
    | "oversize_asset_fee"
    | "paypal_order"
    | "org_plan"
    | "partner_plan";

type OfferRule = {
    /** Sellable unless an explicit blocker applies. */
    pausedByDefault: boolean;
    /** Set this env var to "1" to sell it anyway. */
    overrideEnv: string;
    /** What is missing. Shown to staff, never blamed on the buyer. */
    reason: string;
    /** What must be true before this is sold again. */
    unpauseRequires: string;
};

const OFFER_RULES: Record<PaidOffer, OfferRule> = {
    paywall: {
        pausedByDefault: true,
        overrideEnv: "PAYMENTS_ENABLE_PAYWALL",
        reason: "Paywall payments are collected but unlock no content and pay the creator nothing.",
        unpauseRequires:
            "Buyer entitlement on payment, content delivery, a revenue split, and a real creator payout.",
    },
    promoted_game: {
        pausedByDefault: true,
        overrideEnv: "PAYMENTS_ENABLE_GAME_PROMOTIONS",
        reason: "The promotions page lists a paid game promotion but reports nothing about it: no impressions, no clicks, and no placement anywhere beyond that page.",
        unpauseRequires:
            "Tracked impressions and clicks the buyer can see on their own promotion.",
    },
    asset_purchase: {
        pausedByDefault: false,
        overrideEnv: "PAYMENTS_ENABLE_ASSET_PURCHASE",
        reason: "Asset purchase is enabled.",
        unpauseRequires: "",
    },
    oversize_asset_fee: {
        pausedByDefault: true,
        overrideEnv: "PAYMENTS_ENABLE_OVERSIZE_FEE",
        reason: "The oversize asset fee is calculated and displayed but never actually charged.",
        unpauseRequires: "A charge path that collects the displayed amount.",
    },
    org_plan: {
        pausedByDefault: true,
        overrideEnv: "PAYMENTS_ENABLE_ORG_PLAN",
        reason: "Organization plans are not sold yet: the trader identity a consumer sale must disclose (legal entity name, jurisdiction, company number, registered address) is not published anywhere on the site.",
        unpauseRequires:
            "LEGAL_ENTITY_* configured so /legal/imprint, the footer, the terms and checkout all name the seller, plus one real end-to-end paid test with zero critical issues on /staff/payments.",
    },
    partner_plan: {
        pausedByDefault: true,
        overrideEnv: "PAYMENTS_ENABLE_PARTNER_PLAN",
        reason: "The VinDevs Partner subscription is not sold yet. It inherits the same trader-disclosure blocker as org plans, and the Partner tier is qualified by review before anyone is asked to pay, so the review pipeline, not the checkout, is what ships first.",
        unpauseRequires:
            "LEGAL_ENTITY_* configured so /legal/imprint, the footer, the terms and checkout all name the seller; a decided price published in one place; a fixed-term fulfillment path wired through applyPartnerPaidTerm (there is no recurring-subscription machinery in this codebase, so a term is a term and must not be described as auto-renewing); and one real end-to-end paid test with zero critical issues on /staff/payments.",
    },
    paypal_order: {
        pausedByDefault: true,
        overrideEnv: "PAYMENTS_ENABLE_PAYPAL",
        reason: "A PayPal order is created and the case is moved to awaiting-confirmation, but no capture path exists anywhere in the codebase, so the money is never collected and the deal stalls.",
        unpauseRequires:
            "An order capture call plus webhook-driven fulfillment, matching the Stripe path.",
    },
};

export type OfferAvailability = {
    offer: PaidOffer;
    sellable: boolean;
    reason: string;
    unpauseRequires: string;
};

const isOverridden = (envKey: string) => {
    const raw = process.env[envKey];
    if (typeof raw !== "string") return false;
    const normalized = raw.trim().toLowerCase();
    return normalized === "1" || normalized === "true" || normalized === "yes";
};

export const getOfferAvailability = (offer: PaidOffer): OfferAvailability => {
    const rule = OFFER_RULES[offer];
    const sellable = rule.pausedByDefault ? isOverridden(rule.overrideEnv) : true;
    return {
        offer,
        sellable,
        reason: sellable ? "" : rule.reason,
        unpauseRequires: rule.unpauseRequires,
    };
};

export const listOfferAvailability = (): OfferAvailability[] =>
    (Object.keys(OFFER_RULES) as PaidOffer[]).map(getOfferAvailability);

/**
 * Buyer-facing copy for a paused offer.
 *
 * States plainly that the platform is not taking payment for this yet. It does
 * not invent a temporary-outage story, because the offer is not broken, it was
 * being sold before it was finished.
 */
export const pausedOfferMessage = (offer: PaidOffer) => {
    const availability = getOfferAvailability(offer);
    if (availability.sellable) return null;
    return "This is not for sale yet. We do not take payment for anything we cannot yet deliver end to end.";
};

/**
 * Guard for a checkout entry point. Returns null when selling is allowed, or a
 * ready-to-send refusal when it is not.
 */
export const assertOfferSellable = (offer: PaidOffer) => {
    const availability = getOfferAvailability(offer);
    if (availability.sellable) return null;
    logWarn("Blocked checkout for a paused offer", {
        offer,
        reason: availability.reason,
    });
    return {
        status: 503 as const,
        body: {
            success: false as const,
            paused: true as const,
            error: pausedOfferMessage(offer),
        },
    };
};
