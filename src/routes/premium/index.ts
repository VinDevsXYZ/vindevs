import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadPremiumView } from "@/views/premium";
import Configuration from "@/Configuration";
import {
    PREMIUM_FAQ,
    PREMIUM_FEATURES,
    PREMIUM_GROUPS,
    PREMIUM_HEADLINE_CHANGES,
    getPremiumFeaturesByGroup,
} from "@/services/PremiumCatalogService";
import {
    PREMIUM_ASSET_PLATFORM_FEE_PERCENT,
    STANDARD_ASSET_PLATFORM_FEE_PERCENT,
} from "@/services/AssetMarketplaceService/fees";
import { getPremiumState } from "@/services/PremiumService";
import { getPremiumPacks } from "@/services/Payments/catalog";
import {
    buildSessionUser,
    resolveSessionFromRequest,
} from "@/services/AuthService/sessionStore";
import { buildAbsoluteUrl, escapeHtml, renderPage } from "@utils/render";

// Bump on any public/ux/premium.css change (no --watch → restart to propagate).
const PREMIUM_ASSET_VERSION = "20261109-utils-e";

const formatDate = (value: Date | string | null | undefined) => {
    if (!value) return null;
    const parsed = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(parsed.getTime())) return null;
    return parsed.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
    });
};

const formatUsd = (value: number) =>
    `$${value.toFixed(2).replace(/\.00$/, "")}`;

const renderFeatureStatus = (status: string) => {
    if (status === "preview") {
        // A caveat about completeness, not a premium signal, it takes the
        // product's warning tone, like any other "proceed carefully".
        return '<span class="premium-status" data-state="warning">In preview</span>';
    }
    if (status === "conditional") {
        return '<span class="premium-status">When configured</span>';
    }
    return "";
};

export async function GET(req: Request, res: Response) {
    // Reads, the per-30-day rate maths and the recommended plan all live in
    // src/views/premium/index.ts; this file only renders them.
    const view = await loadPremiumView(buildViewContext(req));
    if (view.kind !== "view") {
        return res.status(500).send("Premium is unavailable right now.");
    }
    const { shell } = view.envelope;
    const {
        premiumState,
        baseMonthlyPrice,
        plans: pricedPacks,
        multipleTerms,
        plansHref,
    } = view.envelope.data;
    const session = shell.sessionUser ? { user: { id: shell.sessionUser.id } } : null;

    const expiresOn = formatDate(premiumState.expiresAt);
    const primaryCtaLabel = premiumState.active
        ? "Extend Premium"
        : multipleTerms
          ? "See plans"
          : "Get Premium";

    // "It does not renew" is the fact a buyer most wants up front, and it is
    // answered properly in the billing section below. Stating it here as well
    // is enough; the plans intro and the closing line used to repeat it too.
    const termsCopy = premiumState.active
        ? `<strong>Premium is active${expiresOn ? ` through ${escapeHtml(expiresOn)}` : ""}.</strong> Buying again adds to those days rather than replacing them.`
        : `<strong>${escapeHtml(formatUsd(baseMonthlyPrice))} for 30 days.</strong> One payment. It does not renew.`;

    const changesMarkup = PREMIUM_HEADLINE_CHANGES.map(
        (change) => `
            <div class="premium-change">
                <dt>${escapeHtml(change.label)}</dt>
                <dd>
                    <span class="premium-change__from">${escapeHtml(change.free)}</span>
                    <span class="premium-sr">changes to</span>
                    <strong class="premium-change__to">${escapeHtml(change.premium)}</strong>
                </dd>
            </div>
        `,
    ).join("");

    const planCards = pricedPacks
        .map(({ pack, rate, discount, featured }) => {
            const buttonMarkup = session
                ? `<button class="apply-button" type="button" data-premium-checkout="${escapeHtml(
                      pack.id,
                  )}">${premiumState.active ? "Extend Premium" : "Choose this plan"}</button>`
                : `<a class="apply-button" href="${escapeHtml(plansHref)}">Sign in to continue</a>`;
            return `
                <article class="premium-plan${featured ? " premium-plan--featured" : ""}">
                    <div class="premium-plan__head">
                        ${pack.badge ? `<span class="premium-plan__badge">${escapeHtml(pack.badge)}</span>` : ""}
                        <h3>${escapeHtml(pack.label)}</h3>
                        ${pack.description ? `<p>${escapeHtml(pack.description)}</p>` : ""}
                    </div>
                    <div class="premium-plan__price">
                        <strong>${escapeHtml(formatUsd(pack.amountUsd))}</strong>
                        <span>for ${pack.days} days</span>
                    </div>
                    ${
                        // Only worth saying when the term is not 30 days,
                        // otherwise it restates the price directly above it.
                        pack.days === 30
                            ? ""
                            : `<p class="premium-plan__rate">${escapeHtml(formatUsd(rate))} per 30 days${
                                  discount > 0
                                      ? ` - <strong>${discount}% less than monthly</strong>`
                                      : ""
                              }</p>`
                    }
                    ${buttonMarkup}
                </article>
            `;
        })
        .join("");

    const groupsMarkup = PREMIUM_GROUPS.map((group) => {
        const features = getPremiumFeaturesByGroup(group.id);
        return `
            <section class="premium-group" aria-labelledby="premium-group-${escapeHtml(group.id)}">
                <div class="premium-group__head">
                    <h2 id="premium-group-${escapeHtml(group.id)}">${escapeHtml(group.title)}</h2>
                </div>
                <ul class="premium-features">
                    ${features
                        .map(
                            (feature) => `
                                <li class="premium-feature">
                                    <a class="premium-feature__title" href="${escapeHtml(feature.href)}">${escapeHtml(feature.title)}</a>
                                    ${renderFeatureStatus(feature.status)}
                                    <p>${escapeHtml(feature.summary)}</p>
                                </li>
                            `,
                        )
                        .join("")}
                </ul>
            </section>
        `;
    }).join("");

    const comparisonRows = PREMIUM_FEATURES.map(
        (feature) => `
            <tr>
                <th scope="row">${escapeHtml(feature.title)}</th>
                <td>${escapeHtml(feature.free)}</td>
                <td>${escapeHtml(feature.premium)}</td>
            </tr>
        `,
    ).join("");

    const faqMarkup = PREMIUM_FAQ.map(
        (item) => `
            <div class="premium-faq__item">
                <dt>${escapeHtml(item.q)}</dt>
                <dd>${escapeHtml(item.a)}</dd>
            </div>
        `,
    ).join("");

    const body = `
        <link rel="stylesheet" href="/ux/premium.css?v=${escapeHtml(PREMIUM_ASSET_VERSION)}" />
        <div class="premium-page">
            <section class="premium-hero" aria-labelledby="premium-title">
                <div class="premium-hero__copy">
                    <span class="premium-kicker">VinDevs Premium</span>
                    <h1 id="premium-title">Sell for ${PREMIUM_ASSET_PLATFORM_FEE_PERCENT}% instead of ${STANDARD_ASSET_PLATFORM_FEE_PERCENT}%, and publish twice as much.</h1>
                    <p class="premium-hero__lead">One paid tier. It cuts the fee VinDevs takes on asset sales, doubles what a portfolio can hold, and turns on the marketplace and workspace tools listed below.</p>
                    <div class="premium-hero__actions">
                        <a class="apply-button" href="${escapeHtml(plansHref)}">${escapeHtml(primaryCtaLabel)}</a>
                        <a class="ghost-button" href="#premium-compare">Compare free and Premium</a>
                    </div>
                    <p class="premium-hero__terms${premiumState.active ? " is-active" : ""}">${termsCopy}</p>
                </div>
                <div class="premium-changes">
                    <h2>What changes on your account</h2>
                    <dl>${changesMarkup}</dl>
                    <p class="premium-changes__note">Portfolio limits count per portfolio, not across your account.</p>
                </div>
            </section>

            <section class="premium-plans${multipleTerms ? "" : " premium-plans--single"}" id="premium-plans" aria-labelledby="premium-plans-title">
                <div class="premium-section-head">
                    <span class="premium-kicker">Pricing</span>
                    <h2 id="premium-plans-title">${
                        multipleTerms
                            ? "Pick how long you want it"
                            : "One tier, one price"
                    }</h2>
                    <p>${
                        multipleTerms
                            ? "Every plan includes the same features. The longer plans work out cheaper per day."
                            : "Everything listed on this page is included. Checkout runs on Stripe."
                    }</p>
                </div>
                <div class="premium-plan-grid${multipleTerms ? "" : " premium-plan-grid--single"}">${planCards}</div>
                <p class="form-status" id="premium-checkout-status" hidden></p>
            </section>

            <section class="premium-groups" aria-label="Premium features by area">
                ${groupsMarkup}
            </section>

            <section class="premium-comparison" id="premium-compare" aria-labelledby="premium-compare-title">
                <div class="premium-section-head">
                    <span class="premium-kicker">Full list</span>
                    <h2 id="premium-compare-title">Free vs. Premium</h2>
                    <p>The ${PREMIUM_FEATURES.length} features Premium changes, and what the free tier gets in each case.</p>
                </div>
                <div class="premium-comparison__scroll" tabindex="0" role="region" aria-labelledby="premium-compare-title">
                    <table>
                        <caption class="premium-sr">Free and Premium limits compared, feature by feature.</caption>
                        <thead>
                            <tr><th scope="col">Feature</th><th scope="col">Free</th><th scope="col">Premium</th></tr>
                        </thead>
                        <tbody>${comparisonRows}</tbody>
                    </table>
                </div>
            </section>

            <section class="premium-faq" aria-labelledby="premium-faq-title">
                <div class="premium-section-head">
                    <span class="premium-kicker">Billing</span>
                    <h2 id="premium-faq-title">Before you pay</h2>
                </div>
                <dl>${faqMarkup}</dl>
            </section>

            <section class="premium-close">
                <div>
                    <h2>${premiumState.active ? "Add more days" : "Start with 30 days"}</h2>
                    <p>${
                        premiumState.active
                            ? `Your current days run to ${expiresOn ? escapeHtml(expiresOn) : "the end of the term"}. Anything you buy now is added on top.`
                            : `${escapeHtml(formatUsd(baseMonthlyPrice))} covers 30 days of everything listed above.`
                    }</p>
                </div>
                <a class="apply-button" href="${escapeHtml(plansHref)}">${escapeHtml(primaryCtaLabel)}</a>
            </section>
        </div>
        <script>
            (() => {
                const status = document.getElementById("premium-checkout-status");
                const setStatus = (message, tone) => {
                    if (!status) return;
                    status.hidden = !message;
                    status.textContent = message || "";
                    // The shell styles and announces status text from
                    // data-tone; anything else renders as a neutral note.
                    if (tone) status.setAttribute("data-tone", tone);
                    else status.removeAttribute("data-tone");
                };
                document.querySelectorAll("[data-premium-checkout]").forEach((button) => {
                    button.addEventListener("click", async () => {
                        const packId = button.getAttribute("data-premium-checkout");
                        if (!packId || button.disabled) return;
                        const original = button.textContent;
                        button.disabled = true;
                        button.setAttribute("aria-busy", "true");
                        // The button already says what is happening; a second
                        // line repeating it is noise, so the status area is
                        // reserved for the failure case.
                        button.textContent = "Opening checkout…";
                        setStatus("", "");
                        try {
                            const response = await fetch("/api/payments/stripe/checkout", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ packId }),
                            });
                            const payload = await response.json().catch(() => null);
                            if (!response.ok || !payload?.url) {
                                throw new Error(payload?.error || "We couldn't reach Stripe to start checkout. You have not been charged. Try again in a moment.");
                            }
                            window.location.href = payload.url;
                        } catch (error) {
                            setStatus(error?.message || "We couldn't reach Stripe to start checkout. You have not been charged. Try again in a moment.", "error");
                            button.disabled = false;
                            button.removeAttribute("aria-busy");
                            button.textContent = original || "Choose this plan";
                        }
                    });
                });
            })();
        </script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
            experienceFlags: {
                premiumActive: premiumState.active,
                premiumExpiresAt: premiumState.expiresAt
                    ? new Date(premiumState.expiresAt).toISOString()
                    : null,
            },
        }),
    );
}
