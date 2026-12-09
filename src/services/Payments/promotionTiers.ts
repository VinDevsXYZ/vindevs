/**
 * The single definition of what a promotion costs.
 *
 * This file exists because the price used to live in four places at once: the
 * tier cards on the promotions page, `getPromotionPriceLabel`,
 * `resolvePromotionPriceCents`, and a `fallbackPrice` ladder inside the Stripe
 * session builder. A buyer read one of them and Stripe charged another. Every
 * surface now derives from this record, so the page cannot drift ahead of the
 * charge.
 *
 * All three tiers are recurring subscriptions. That is a product fact, not an
 * implementation detail, the cadence strings say so out loud, because "$5 /
 * 24 hours" reads as a one-off charge and is not one.
 */

export type PromotionTierKey = "daily" | "weekly" | "monthly";

export type PromotionTier = {
    key: PromotionTierKey;
    /** Product name shown on the card and in the Stripe line item. */
    label: string;
    cents: number;
    interval: "day" | "week" | "month";
    /** Days of listing bought by one interval, used to stamp `expiresAt`. */
    days: number;
    /** Env var holding a per-tier Stripe Price ID. Optional. */
    priceEnv: string;
    /** Rendered price, e.g. "$15". */
    priceLabel: string;
    /**
     * Rendered cadence, e.g. "per week".
     *
     * Deliberately does NOT repeat "renews until cancelled": the paragraph
     * directly beneath the tier cards states the renewal, cancellation and
     * refund rules in full, so carrying a fragment of it on all three cards was
     * the same sentence four times on one screen.
     */
    cadenceLabel: string;
};

export const PROMOTION_TIERS: Record<PromotionTierKey, PromotionTier> = {
    daily: {
        key: "daily",
        label: "Daily",
        cents: 500,
        interval: "day",
        days: 1,
        priceEnv: "STRIPE_PROMOTION_PRICE_DAILY",
        priceLabel: "$5",
        cadenceLabel: "per day",
    },
    weekly: {
        key: "weekly",
        label: "Weekly",
        cents: 1500,
        interval: "week",
        days: 7,
        priceEnv: "STRIPE_PROMOTION_PRICE_WEEKLY",
        priceLabel: "$15",
        cadenceLabel: "per week",
    },
    monthly: {
        key: "monthly",
        label: "Monthly",
        cents: 3000,
        interval: "month",
        days: 30,
        priceEnv: "STRIPE_PROMOTION_PRICE_MONTHLY",
        priceLabel: "$30",
        cadenceLabel: "per month",
    },
};

export const PROMOTION_TIER_KEYS = Object.keys(
    PROMOTION_TIERS,
) as PromotionTierKey[];

export const isPromotionTierKey = (value: unknown): value is PromotionTierKey =>
    typeof value === "string" && value in PROMOTION_TIERS;

/**
 * Falls back to monthly.
 *
 * The tier cards pre-select WEEKLY, so a submit that loses the `tier` field
 * would bill more than the buyer was looking at. `checkout.ts` therefore
 * rejects a missing or unrecognised tier outright rather than relying on this
 * fallback; keep the two in step if that ever changes.
 */
export const resolvePromotionTier = (value: unknown): PromotionTier =>
    isPromotionTierKey(value) ? PROMOTION_TIERS[value] : PROMOTION_TIERS.monthly;

/**
 * A per-tier Stripe Price ID, when one is configured.
 *
 * Returns null when the env var is unset, which is the normal case, the
 * session builder then constructs `price_data` from this same record, so the
 * amount always matches the card. It deliberately does NOT fall back to a
 * single shared price ID: that is exactly the bug this file replaces, where one
 * configured price silently billed every tier at the same amount.
 */
export const resolvePromotionPriceId = (tier: PromotionTier): string | null => {
    const raw = process.env[tier.priceEnv];
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    return trimmed.length ? trimmed : null;
};
