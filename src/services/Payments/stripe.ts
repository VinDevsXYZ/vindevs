import Stripe from "stripe";
import Configuration from "@/Configuration";
import type { OrgPlanPack, StripePack } from "./catalog";
import {
    resolvePromotionPriceId,
    resolvePromotionTier,
} from "./promotionTiers";

const STRIPE_API_VERSION = "2026-02-25.clover";

let cachedStripe: Stripe | null = null;

const getStripeClient = () => {
    if (cachedStripe) return cachedStripe;
    const secretKey = Configuration.thirdParty.stripe.secretKey;
    if (!secretKey) {
        throw new Error("Stripe is not configured. Set STRIPE_SECRET_KEY.");
    }
    cachedStripe = new Stripe(secretKey, { apiVersion: STRIPE_API_VERSION as any });
    return cachedStripe;
};

const resolveCheckoutUrls = () => {
    const successUrl = Configuration.thirdParty.stripe.successUrl;
    const cancelUrl = Configuration.thirdParty.stripe.cancelUrl;
    if (!successUrl || !cancelUrl) {
        throw new Error(
            "Stripe checkout URLs are not configured. Set STRIPE_SUCCESS_URL and STRIPE_CANCEL_URL."
        );
    }
    return { successUrl, cancelUrl };
};

const toCents = (amountUsd: number) => Math.max(50, Math.round(amountUsd * 100));

const ensureSessionParam = (url: string) => {
    if (!url) return url;
    if (url.includes("{CHECKOUT_SESSION_ID}")) return url;
    if (url.includes("session_id=")) return url;
    const joiner = url.includes("?") ? "&" : "?";
    return `${url}${joiner}session_id={CHECKOUT_SESSION_ID}`;
};

const resolveAssetCheckoutUrls = () => {
    const baseUrl = Configuration.webApp.baseUrl.replace(/\/$/, "");
    return {
        successUrl: `${baseUrl}/marketplace/assets?payment=success`,
        cancelUrl: `${baseUrl}/marketplace/assets?payment=cancel`,
    };
};

const resolvePortfolioImporterCheckoutUrls = () => {
    const baseUrl = Configuration.webApp.baseUrl.replace(/\/$/, "");
    return {
        successUrl: `${baseUrl}/portfolios/create?payment=success`,
        cancelUrl: `${baseUrl}/portfolios/create?payment=cancel`,
    };
};

export const createStripeCheckoutSession = async (
    userId: string,
    pack: StripePack
) => {
    const stripe = getStripeClient();
    const { successUrl, cancelUrl } = resolveCheckoutUrls();
    const amountUsd = pack.amountUsd;
    const lineItem = pack.stripePriceId
        ? {
              price: pack.stripePriceId,
              quantity: 1,
          }
        : {
              price_data: {
                  currency: "usd",
                  unit_amount: toCents(amountUsd),
                  product_data: {
                      name: pack.label,
                      description: pack.description ?? undefined,
                  },
              },
              quantity: 1,
          };

    const metadata: Record<string, string> = {
        type: pack.type,
        packId: pack.id,
        userId,
    };

    if (pack.type === "vintokens") {
        metadata.vinTokens = String(pack.tokens);
    }

    if (pack.type === "premium") {
        metadata.premiumDays = String(pack.days);
    }

    const mode =
        pack.type === "premium" && pack.stripeMode === "subscription"
            ? "subscription"
            : "payment";

    const session = await stripe.checkout.sessions.create({
        mode,
        line_items: [lineItem],
        client_reference_id: userId,
        success_url: ensureSessionParam(successUrl),
        cancel_url: cancelUrl,
        metadata,
        allow_promotion_codes: true,
    });

    if (!session.url) {
        throw new Error("Stripe checkout session did not return a URL.");
    }

    return session;
};

/**
 * Checkout for an organization plan term.
 *
 * Deliberately not built on createStripeCheckoutSession: that one hard-sets
 * `allow_promotion_codes: true`, which would let any account-wide coupon land on
 * an annual plan, and it carries no org metadata, so fulfillment would have no
 * idea which organization to credit.
 *
 * `mode: "payment"` is the whole design. A fixed 12-month term that simply ends
 * is not a negative-option offer, so it carries none of the auto-renewal
 * consent, acknowledgement and cancellation duties a subscription would, and
 * the webhook's `invoice.paid` branch only knows how to renew game promotions,
 * so a real subscription here would charge a second year and deliver nothing.
 */
export const createStripeOrgPlanCheckoutSession = async ({
    userId,
    orgId,
    orgName,
    pack,
    successUrl,
    cancelUrl,
}: {
    userId: string;
    orgId: string;
    orgName: string;
    pack: OrgPlanPack;
    successUrl: string;
    cancelUrl: string;
}) => {
    const stripe = getStripeClient();

    const lineItem = pack.stripePriceId
        ? { price: pack.stripePriceId, quantity: 1 }
        : {
              price_data: {
                  currency: "usd",
                  unit_amount: toCents(pack.amountUsd),
                  product_data: {
                      name: `${pack.label}, ${orgName}`,
                      description:
                          pack.description ??
                          `${pack.days}-day organization plan. Does not auto-renew.`,
                  },
              },
              quantity: 1,
          };

    const session = await stripe.checkout.sessions.create({
        mode: "payment",
        line_items: [lineItem],
        client_reference_id: userId,
        success_url: ensureSessionParam(successUrl),
        cancel_url: cancelUrl,
        // A business buyer needs an invoice carrying their own details, and
        // billing address + tax id are what make destination VAT/sales tax
        // correct rather than guessed.
        customer_creation: "always",
        billing_address_collection: "required",
        tax_id_collection: { enabled: true },
        invoice_creation: { enabled: true },
        // Never let an account-wide coupon land on an annual plan.
        allow_promotion_codes: false,
        metadata: {
            type: "org_plan",
            packId: pack.id,
            userId,
            orgId,
            planDays: String(pack.days),
            planSeats: String(pack.seats),
        },
    });

    if (!session.url) {
        throw new Error("Stripe checkout session did not return a URL.");
    }

    return session;
};

export const createStripePaywallCheckoutSession = async ({
    ownerUserId,
    amountUsd,
    title,
    description,
}: {
    ownerUserId: string;
    amountUsd: number;
    title?: string;
    description?: string | null;
}) => {
    if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
        throw new Error("Paywall amount must be greater than zero.");
    }

    const stripe = getStripeClient();
    const { successUrl, cancelUrl } = resolveCheckoutUrls();

    const productName = (title || "Paywall Access").trim().slice(0, 120);
    const productDescription = description?.trim().slice(0, 300) || undefined;

    const session = await stripe.checkout.sessions.create({
        mode: "payment",
        line_items: [
            {
                price_data: {
                    currency: "usd",
                    unit_amount: toCents(amountUsd),
                    product_data: {
                        name: productName || "Paywall Access",
                        description: productDescription,
                    },
                },
                quantity: 1,
            },
        ],
        client_reference_id: ownerUserId,
        success_url: ensureSessionParam(successUrl),
        cancel_url: cancelUrl,
        metadata: {
            type: "paywall",
            userId: ownerUserId,
            paywallAmountUsd: amountUsd.toFixed(2),
        },
        allow_promotion_codes: true,
    });

    if (!session.url) {
        throw new Error("Stripe checkout session did not return a URL.");
    }

    return session;
};

export const createStripePortfolioImporterCheckoutSession = async ({
    userId,
    portfolioId,
    portfolioSlug,
    portfolioTitle,
}: {
    userId: string;
    portfolioId: string;
    portfolioSlug: string;
    portfolioTitle?: string | null;
}) => {
    const stripe = getStripeClient();
    const { successUrl, cancelUrl } = resolvePortfolioImporterCheckoutUrls();
    const productLabel = (portfolioTitle || "Portfolio").trim().slice(0, 80);

    const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        line_items: [
            {
                price_data: {
                    currency: "usd",
                    unit_amount: toCents(2.99),
                    recurring: { interval: "month" },
                    product_data: {
                        name: `Portfolio Importer (${productLabel})`,
                        description:
                            "Required monthly subscription to publish imported portfolio sites.",
                    },
                },
                quantity: 1,
            },
        ],
        client_reference_id: userId,
        success_url: ensureSessionParam(successUrl),
        cancel_url: cancelUrl,
        metadata: {
            type: "portfolio_importer_subscription",
            userId,
            portfolioId,
            portfolioSlug,
        },
        subscription_data: {
            metadata: {
                type: "portfolio_importer_subscription",
                userId,
                portfolioId,
                portfolioSlug,
            },
        },
        allow_promotion_codes: true,
    });

    if (!session.url) {
        throw new Error("Stripe checkout session did not return a URL.");
    }

    return session;
};

export const createStripeAssetCheckoutSession = async ({
    userId,
    items,
}: {
    userId: string;
    items: Array<{
        id: string;
        title: string;
        description?: string | null;
        amountUsd: number;
    }>;
}) => {
    if (!items.length) {
        throw new Error("No assets provided for checkout.");
    }
    const stripe = getStripeClient();
    const { successUrl, cancelUrl } = resolveAssetCheckoutUrls();

    const lineItems = items.map((item) => ({
        price_data: {
            currency: "usd",
            unit_amount: toCents(item.amountUsd),
            product_data: {
                name: item.title,
                description: item.description
                    ? item.description.slice(0, 300)
                    : undefined,
            },
        },
        quantity: 1,
    }));

    const metadata: Record<string, string> = {
        type: "asset_purchase",
        userId,
        listingIds: items.map((item) => item.id).join(","),
        itemCount: String(items.length),
    };

    const session = await stripe.checkout.sessions.create({
        mode: "payment",
        line_items: lineItems,
        client_reference_id: userId,
        success_url: ensureSessionParam(successUrl),
        cancel_url: cancelUrl,
        metadata,
        // No promotion codes: an asset sale owes the seller their share of the
        // listed price, so a discount would come out of money that is not the
        // platform's to give away.
    });

    if (!session.url) {
        throw new Error("Stripe checkout session did not return a URL.");
    }

    return session;
};

export const createStripeMiddlemanCheckoutSession = async ({
    userId,
    caseId,
    amountUsd,
    baseAmountUsd,
    platformFeeUsd,
    description,
}: {
    userId: string;
    caseId: string;
    amountUsd: number;
    baseAmountUsd?: number;
    platformFeeUsd?: number;
    description?: string | null;
}) => {
    if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
        throw new Error("amountUsd must be greater than zero.");
    }
    const stripe = getStripeClient();
    const baseUrl = Configuration.webApp.baseUrl.replace(/\/$/, "");
    // Encode the caseId so ids containing spaces/odd chars still yield a valid
    // absolute URL (Stripe rejects malformed success/cancel URLs).
    const safeCaseId = encodeURIComponent(String(caseId).trim());
    const successUrl = ensureSessionParam(
        `${baseUrl}/cases/${safeCaseId}?payment=success`
    );
    const cancelUrl = `${baseUrl}/cases/${safeCaseId}?payment=cancel`;

    const unitAmount = toCents(amountUsd);
    // Both the expiry and the idempotency key are quantized to the same hour
    // bucket: Stripe rejects a reused idempotency key whose params changed, so
    // a second-precision expires_at would break retry dedupe. Within the hour,
    // a duplicate create returns the SAME session; across hours the caller's
    // stored-session reuse guard takes over.
    const hourBucket = Math.floor(Date.now() / 3_600_000);
    const session = await stripe.checkout.sessions.create(
        {
            mode: "payment",
            // A payment link for a deal must not outlive the deal. Without this
            // a stale link stayed payable indefinitely and money could arrive
            // on a closed case (detected, but better prevented).
            expires_at: hourBucket * 3600 + 24 * 60 * 60,
            line_items: [
                {
                    price_data: {
                        currency: "usd",
                        unit_amount: unitAmount,
                        product_data: {
                            // Not "escrow": this settles into the platform's
                            // ordinary Stripe balance, with no trust account and
                            // no third party supervising custody. The buyer's
                            // card statement is the last place to overstate what
                            // their money is protected by.
                            name: "VinDevs protected deal payment",
                            description: description?.slice(0, 300) || undefined,
                        },
                    },
                    quantity: 1,
                },
            ],
            client_reference_id: userId,
            success_url: successUrl,
            cancel_url: cancelUrl,
            metadata: {
                type: "middleman",
                userId,
                caseId,
                caseAmountUsd:
                    typeof baseAmountUsd === "number"
                        ? baseAmountUsd.toFixed(2)
                        : amountUsd.toFixed(2),
                platformFeeUsd:
                    typeof platformFeeUsd === "number"
                        ? platformFeeUsd.toFixed(2)
                        : "0.00",
                totalChargeUsd: amountUsd.toFixed(2),
            },
            // Promotion codes are deliberately NOT allowed here. This charge
            // funds a seller's principal plus the platform fee; a discount would
            // reduce amount_total below the principal VinDevs still owes the
            // seller, turning a sale into a loss.
        },
        {
            // Same case at the same amount within the same hour returns the
            // SAME session instead of minting another payable link. One case
            // previously produced four sessions and two duplicate charges
            // because every regeneration created a new one.
            idempotencyKey: `middleman:${caseId}:${unitAmount}:${hourBucket}`,
        }
    );

    if (!session.url) {
        throw new Error("Stripe checkout session did not return a URL.");
    }

    return session;
};

export const createStripePromotionCheckoutSession = async ({
    userId,
    promotionId,
    tier = "monthly",
    category = "game",
}: {
    userId: string;
    promotionId: string;
    tier?: string;
    category?: string;
}) => {
    const stripe = getStripeClient();
    const baseUrl = Configuration.webApp.baseUrl.replace(/\/$/, "");
    const successUrl = ensureSessionParam(
        `${baseUrl}/promoted-games?payment=success`
    );
    const cancelUrl = `${baseUrl}/promoted-games?payment=cancel`;

    // One price source for the card, the charge and the invoice. A per-tier
    // Price ID is used when configured; otherwise the amount is built from the
    // same record the page renders. There is deliberately no single shared
    // price ID fallback, that used to bill all three tiers at one amount while
    // the page kept showing three.
    const resolvedTier = resolvePromotionTier(tier);
    const priceId = resolvePromotionPriceId(resolvedTier);
    const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = priceId
        ? [
              {
                  price: priceId,
                  quantity: 1,
              },
          ]
        : [
              {
                  price_data: {
                      currency: "usd",
                      unit_amount: resolvedTier.cents,
                      recurring: { interval: resolvedTier.interval },
                      product_data: {
                          name: `VinDevs promotion, billed every ${resolvedTier.interval}`,
                          description: `Your Roblox game listed on the VinDevs promotions page. Renews every ${resolvedTier.interval} until you cancel it.`,
                      },
                  },
                  quantity: 1,
              },
          ];

    const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        line_items: lineItems,
        client_reference_id: userId,
        success_url: successUrl,
        cancel_url: cancelUrl,
        metadata: {
            type: "promoted_game",
            userId,
            promotionId,
            tier: resolvedTier.key,
            category,
        },
        allow_promotion_codes: true,
    });

    if (!session.url) {
        throw new Error("Stripe checkout session did not return a URL.");
    }

    return session;
};

export const retrieveStripeCheckoutSession = async (sessionId: string) => {
    const stripe = getStripeClient();
    return stripe.checkout.sessions.retrieve(sessionId);
};

export const isStripeConfigured = () =>
    Boolean(Configuration.thirdParty.stripe.secretKey);

export const createStripeProjectCreditsCheckoutSession = async ({
    userId,
    projectId,
    projectName,
    amountUsd,
}: {
    userId: string;
    projectId: string;
    projectName: string;
    amountUsd: number;
}) => {
    const stripe = getStripeClient();
    const cleanAmount = Math.max(10, Math.min(25_000, Math.round(amountUsd)));
    const baseUrl = Configuration.webApp.baseUrl.replace(/\/$/, "");
    const projectParam = encodeURIComponent(projectId);
    const successUrl = ensureSessionParam(
        `${baseUrl}/workspaces/game-projects?project=${projectParam}&credits=success`,
    );
    const cancelUrl = `${baseUrl}/workspaces/game-projects?project=${projectParam}&credits=cancel`;

    const session = await stripe.checkout.sessions.create({
        mode: "payment",
        line_items: [
            {
                price_data: {
                    currency: "usd",
                    unit_amount: toCents(cleanAmount),
                    product_data: {
                        name: `VinDevs Credits ($${cleanAmount.toLocaleString("en-US")})`,
                        description: `Project credit charge for ${projectName} (held by VinDevs for contributor milestone allocation).`,
                    },
                },
                quantity: 1,
            },
        ],
        client_reference_id: userId,
        success_url: successUrl,
        cancel_url: cancelUrl,
        invoice_creation: { enabled: true },
        allow_promotion_codes: false,
        metadata: {
            type: "project_credits",
            userId,
            projectId,
            amountUsd: String(cleanAmount),
        },
    });

    if (!session.url) {
        throw new Error("Stripe checkout session did not return a URL.");
    }

    return session;
};

/**
 * Every Checkout Session created since `sinceMs`, following pagination.
 *
 * Used by reconciliation: Stripe is the authority on what was actually
 * collected, so recovery and reporting both start from Stripe's list rather
 * than from local rows (local rows are precisely what goes missing when
 * fulfillment does not run).
 */
export const listStripeCheckoutSessionsSince = async (
    sinceMs: number,
    { status }: { status?: "open" | "complete" | "expired" } = {}
) => {
    const stripe = getStripeClient();
    const sessions: Stripe.Checkout.Session[] = [];
    const params: Stripe.Checkout.SessionListParams = {
        created: { gte: Math.floor(sinceMs / 1000) },
        limit: 100,
    };
    if (status) params.status = status;
    for await (const session of stripe.checkout.sessions.list(params)) {
        sessions.push(session);
    }
    return sessions;
};

/**
 * The PaymentIntent behind a session, expanded with its latest charge, so a
 * reconciliation can read the Stripe processing fee and the settled net rather
 * than estimating them.
 */
export const retrieveStripePaymentIntent = async (paymentIntentId: string) => {
    const stripe = getStripeClient();
    return stripe.paymentIntents.retrieve(paymentIntentId, {
        expand: ["latest_charge.balance_transaction"],
    });
};

export const cancelStripeSubscription = async (subscriptionId: string) => {
    const stripe = getStripeClient();
    return stripe.subscriptions.update(subscriptionId, {
        cancel_at_period_end: true,
    });
};

export const constructStripeEvent = (
    payload: Buffer,
    signature: string | string[] | undefined
) => {
    const stripe = getStripeClient();
    const webhookSecret = Configuration.thirdParty.stripe.webhookSecret;
    if (!webhookSecret) {
        throw new Error("Stripe webhook secret is not configured.");
    }
    if (!signature || Array.isArray(signature)) {
        throw new Error("Missing Stripe signature header.");
    }
    return stripe.webhooks.constructEvent(payload, signature, webhookSecret);
};
