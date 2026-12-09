import type { Request, Response } from "express";
import { renderPage } from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load as loadCurrencyView } from "@/views/currency";

// Every read, both payment-rail switches and the catalog constants live in
// src/views/currency/index.ts.

// Bump on any public/ux/currency.css change (no --watch → restart to propagate).
const CURRENCY_ASSET_VERSION = "20261109-utils-e";

export async function GET(req: Request, res: Response) {
    const view = await loadCurrencyView(buildViewContext(req));
    if (view.kind === "redirect")
        return res.redirect(view.status ?? 302, view.location);
    if (view.kind !== "view")
        return res.status(view.status).send(view.message);

    const { shell, data } = view.envelope;
    const HYPE_MODE_NAME = data.hype.name;
    const HYPE_WIFI_WARNING = data.hype.wifiWarning;
    const HYPE_UNLOCK_COST = data.hype.defaultCost;
    const VINTOKEN_EXCHANGE_RATE = data.vinylExchangeRate;
    const initialExperienceJson = data.experience
        ? JSON.stringify(data.experience).replace(/</g, "\\u003c")
        : "null";
    const catalogJson = JSON.stringify(data.decorationCatalog).replace(
        /</g,
        "\\u003c"
    );
    const stripeCatalogJson = JSON.stringify(data.stripe.catalog).replace(
        /</g,
        "\\u003c"
    );
    const stripeEnabled = data.stripe.enabled;
    const robuxCatalogJson = JSON.stringify(data.robux.packs).replace(
        /</g,
        "\\u003c"
    );
    const robuxEnabled = data.robux.enabled;
    const robuxWarningMessage = data.robux.warningMessage;
    const paymentState = data.paymentState;
    const vinyls = data.balances.vinyls;
    const vinTokenLabel = data.balances.vinTokensLabel;
    const vinylsLabel = data.balances.vinylsLabel;
    const hypeUnlocked = data.hype.unlocked;
    const hypeCost = data.hype.cost;
    const premiumActive = data.premium.active;

    const body = `
        <link rel="stylesheet" href="/ux/currency.css?v=${CURRENCY_ASSET_VERSION}" />
        <div class="shop-layout">
        <aside class="shop-nav" aria-label="Shop sections">
            <nav class="shop-nav__group">
                <p class="shop-nav__label" id="shop-nav-shop">Shop</p>
                <ul aria-labelledby="shop-nav-shop">
                    <li><a href="#overview" data-shop-link>Overview</a></li>
                    <li><a href="#decorations" data-shop-link>Decorations</a></li>
                    <li><a href="#theme-mode" data-shop-link>${HYPE_MODE_NAME}</a></li>
                    <li><a href="#premium" data-shop-link>Premium</a></li>
                </ul>
            </nav>
            <nav class="shop-nav__group">
                <p class="shop-nav__label" id="shop-nav-wallet">Wallet</p>
                <ul aria-labelledby="shop-nav-wallet">
                    <li><a href="#buy-vintokens" data-shop-link>Buy with a card</a></li>
                    <li><a href="#buy-robux" data-shop-link>Buy with Robux</a></li>
                    <li><a href="#other-methods" data-shop-link>Other methods</a></li>
                </ul>
            </nav>
            <div class="shop-nav__promo">
                <p class="shop-nav__promo-title">Premium</p>
                <p class="shop-nav__promo-body">${premiumActive ? "Active on your account. The premium decorations are already yours." : "Includes the premium decorations, private voice rooms, and reduced asset seller fees."}</p>
                <a class="${premiumActive ? "ghost-button" : "apply-button"}" href="${premiumActive ? "/premium" : "#premium"}">${premiumActive ? "Manage" : "Get Premium"}</a>
            </div>
        </aside>
        <div class="shop-layout__main">
        <section class="shop-hero" id="overview">
            <div class="shop-hero__copy">
                <h1>Decorations for your portfolio and listings</h1>
                <p>
                    Buy a decoration once and keep it. Apply it to your portfolio, your listings, or both. ${HYPE_MODE_NAME} carries it across the rest of VinDevs.
                </p>
                <div class="shop-hero__actions">
                    <a class="apply-button" href="#decorations">Browse decorations</a>
                    <a class="ghost-button" href="#buy-vintokens">Buy VinTokens</a>
                </div>
                <ul class="shop-hero__facts">
                    <li><strong id="shop-fact-count">&mdash;</strong><span>decorations</span></li>
                    <li><strong id="shop-fact-from">&mdash;</strong><span>cheapest, in VinTokens</span></li>
                    <li><strong>One&nbsp;time</strong><span>no subscription</span></li>
                </ul>
            </div>
            <div class="shop-hero__art" id="shop-hero-art" aria-hidden="true"></div>
        </section>
        <section class="currency-section" id="decorations">
            <h2 id="currency-shop-decorations">Decorations</h2>
            <p class="subtle">Buying spends VinTokens straight away. Applying one costs nothing.</p>
            <div class="shop-sections" id="currency-decoration-sections"></div>
            <p class="form-status currency-status" id="currency-status" hidden></p>
        </section>
        <section class="currency-section" id="theme-mode">
            <h2>${HYPE_MODE_NAME}</h2>
            <p class="subtle">${HYPE_WIFI_WARNING}</p>
            <div class="shop-hud-row">
                <button class="apply-button" id="currency-hype-purchase" ${hypeUnlocked ? "disabled" : ""}>
                    ${hypeUnlocked ? `${HYPE_MODE_NAME} unlocked` : `Unlock for ${hypeCost} VinTokens`}
                </button>
                ${hypeUnlocked ? "" : `<span class="shop-card-rarity">Costs ${hypeCost} VinTokens, one time</span>`}
            </div>
        </section>
        <section class="currency-section" id="buy-vintokens">
            <h2>Buy VinTokens with a card</h2>
            <p class="subtle">Card checkout runs through Stripe and credits VinTokens as soon as it clears.</p>
            <div class="shop-grid" id="currency-stripe-vintokens"></div>
            <p class="form-status currency-status" id="currency-stripe-status" hidden></p>
        </section>
        <section class="currency-section" id="premium">
            <div class="shop-section-header">
                <div>
                    <h2>Premium</h2>
                    <p class="subtle">Premium is a subscription, separate from ${HYPE_MODE_NAME}. It includes the premium decorations, private voice rooms, Focus Mode, marketplace bookmarks and views, larger portfolios, listing accents, and reduced asset seller fees.</p>
                </div>
                <a class="ghost-button" href="/premium">Compare plans</a>
            </div>
            <div class="shop-grid" id="currency-stripe-premium"></div>
        </section>
        <section class="currency-section" id="buy-robux">
            <h2>Buy VinTokens with Robux</h2>
            <p class="subtle">
                Robux buys VinTokens only, not Premium. The listed Robux amount already includes marketplace tax and DevEx tax, which is why it costs more than the card price.
            </p>
            <ul class="buy-list" id="currency-robux-vintokens"></ul>
            <p class="currency-note" id="currency-robux-warning">${robuxWarningMessage}</p>
            <p class="form-status currency-status" id="currency-robux-status" hidden></p>
        </section>
        <section class="currency-section" id="other-methods">
            <h2>Other payment methods</h2>
            <p class="subtle">USDT and PayPal are arranged manually, so these are slower than card or Robux checkout.</p>
            <ul class="currency-alt">
                <li>
                    <strong>USDT (TRC20)</strong>
                    <span>Useful for large amounts.</span>
                    <a class="ghost-button" href="mailto:billing@vindevs.xyz?subject=VinTokens%20USDT%20Purchase">Email billing</a>
                </li>
                <li>
                    <strong>PayPal</strong>
                    <span>PayPal balance or a linked card. Processing fees apply.</span>
                    <a class="ghost-button" href="https://paypal.me/VinDevs" target="_blank" rel="noopener">Open PayPal</a>
                </li>
            </ul>
        </section>
        </div>
        <aside class="shop-wallet" aria-label="Your wallet">
            <section class="wallet-card wallet-card--balance">
                <h2 class="wallet-card__title">Your balance</h2>
                <dl class="currency-wallet">
                    <div class="currency-balance">
                        <dt>VinTokens</dt>
                        <dd><span class="vt-coin" aria-hidden="true"></span><span id="currency-vintokens">${vinTokenLabel}</span></dd>
                    </div>
                    <div class="currency-balance">
                        <dt>Vinyls</dt>
                        <dd><span class="vy-coin" aria-hidden="true"></span><span id="currency-vinyls">${vinylsLabel}</span></dd>
                    </div>
                </dl>
            </section>
            <section class="wallet-card" id="currency-owned-card" hidden>
                <h2 class="wallet-card__title">Your decorations</h2>
                <p class="wallet-owned" id="currency-owned-count"></p>
                <dl class="wallet-applied">
                    <div>
                        <dt>Portfolio</dt>
                        <dd id="currency-applied-portfolio">None</dd>
                    </div>
                    <div>
                        <dt>Listings</dt>
                        <dd id="currency-applied-marketplace">None</dd>
                    </div>
                </dl>
            </section>
            <section class="wallet-card" id="wallet-packs-card" hidden>
                <h2 class="wallet-card__title">Buy VinTokens</h2>
                <ul class="wallet-packs" id="wallet-packs"></ul>
                <p class="wallet-card__note">Each opens Stripe checkout.</p>
                <p class="form-status currency-status" id="wallet-packs-status" hidden></p>
            </section>
            <section class="wallet-card">
                <h2 class="wallet-card__title">Trade Vinyls</h2>
                <p class="wallet-card__note">${VINTOKEN_EXCHANGE_RATE} Vinyls become 1 VinToken. Trading is one-way.</p>
                <form id="vinyls-convert-form" class="currency-convert">
                    <label class="currency-convert__field" for="vinyls-convert-amount">
                        <span>Vinyls to trade</span>
                        <input
                            id="vinyls-convert-amount"
                            type="number"
                            inputmode="numeric"
                            min="${VINTOKEN_EXCHANGE_RATE}"
                            step="${VINTOKEN_EXCHANGE_RATE}"
                            max="${vinyls}"
                            aria-describedby="vinyls-convert-preview"
                        />
                    </label>
                    <button class="ghost-button" type="submit">Trade</button>
                    <p class="currency-convert__hint" id="vinyls-convert-preview">${VINTOKEN_EXCHANGE_RATE} Vinyls &rarr; 1 VinToken</p>
                </form>
                <p class="form-status currency-status" id="vinyls-convert-status" hidden></p>
            </section>
        </aside>
        </div>
        <div class="vshop-pop" id="vshop-pop" data-open="false" role="dialog" aria-modal="true" aria-hidden="true">
            <div class="vshop-pop__scrim" data-pop-dismiss></div>
            <div class="vshop-pop__card">
                <button type="button" class="vshop-pop__dismiss" data-pop-dismiss aria-label="Close">&times;</button>
                <div class="vshop-pop__preview" id="vshop-pop-preview" hidden><i></i></div>
                <div class="vshop-pop__orb" id="vshop-pop-orb">&#9733;</div>
                <h3 class="vshop-pop__title" id="vshop-pop-title"></h3>
                <p class="vshop-pop__body" id="vshop-pop-body"></p>
                <div class="vshop-pop__meta" id="vshop-pop-meta"></div>
                <div class="vshop-pop__meter" id="vshop-pop-meter" hidden><i></i></div>
                <div class="vshop-pop__actions" id="vshop-pop-actions"></div>
            </div>
        </div>
        <script type="application/json" id="currency-catalog">${catalogJson}</script>
        <script type="application/json" id="currency-experience">${initialExperienceJson}</script>
        <script type="application/json" id="currency-stripe-catalog">${stripeCatalogJson}</script>
        <script type="application/json" id="currency-robux-catalog">${robuxCatalogJson}</script>
        <script>
            (() => {
                const catalogEl = document.getElementById("currency-catalog");
                const experienceEl = document.getElementById("currency-experience");
                const stripeCatalogEl = document.getElementById("currency-stripe-catalog");
                const robuxCatalogEl = document.getElementById("currency-robux-catalog");
                const hypeButton = document.getElementById("currency-hype-purchase");
                const sectionsContainer = document.getElementById("currency-decoration-sections");
                const status = document.getElementById("currency-status");
                const stripeStatus = document.getElementById("currency-stripe-status");
                const stripeVinContainer = document.getElementById("currency-stripe-vintokens");
                const stripePremiumContainer = document.getElementById("currency-stripe-premium");
                const robuxContainer = document.getElementById("currency-robux-vintokens");
                const robuxStatus = document.getElementById("currency-robux-status");
                const statVin = document.getElementById("currency-vintokens");
                const statVinyls = document.getElementById("currency-vinyls");
                const convertForm = document.getElementById("vinyls-convert-form");
                const convertInput = document.getElementById("vinyls-convert-amount");
                const convertPreview = document.getElementById("vinyls-convert-preview");
                const convertStatus = document.getElementById("vinyls-convert-status");
                const vinylsRate = ${VINTOKEN_EXCHANGE_RATE};
                const formatNumber = (value) => {
                    const num = typeof value === "number" ? value : Number(value || 0);
                    return Number.isFinite(num) ? num.toLocaleString("en-US") : "0";
                };
                const formatUsd = (value) => {
                    const num = typeof value === "number" ? value : Number(value || 0);
                    return Number.isFinite(num) ? "$" + num.toFixed(2) : "$0.00";
                };
                const parseJsonSafe = (text) => {
                    try {
                        return text ? JSON.parse(text) : null;
                    } catch (error) {
                        return null;
                    }
                };
                const catalog = parseJsonSafe(catalogEl?.textContent) || [];
                const stripeCatalog = parseJsonSafe(stripeCatalogEl?.textContent) || {};
                const robuxCatalog = parseJsonSafe(robuxCatalogEl?.textContent) || [];
                const stripeEnabled = ${stripeEnabled ? "true" : "false"};
                const robuxEnabled = ${robuxEnabled ? "true" : "false"};
                const paymentState = ${JSON.stringify(paymentState).replace(/</g, "\\u003c")};
                let experience = parseJsonSafe(experienceEl?.textContent);
                const isPremium = () => Boolean(experience?.premium?.active);
                const rarityOrder = { legendary: 0, epic: 1, rare: 2, common: 3 };
                const rarityLabels = {
                    legendary: "Legendary",
                    epic: "Epic",
                    rare: "Rare",
                    common: "Common",
                };
                const resolveRarity = (pack) => pack.rarity || (pack.requiresPremium ? "epic" : "common");

                const setStatus = (message, tone = "info") => {
                    if (!status) return;
                    if (!message) {
                        status.hidden = true;
                        status.removeAttribute("data-tone");
                        status.textContent = "";
                        return;
                    }
                    status.textContent = message;
                    status.hidden = false;
                    // .form-status[data-tone] is the product's status component;
                    // writing raw hex to inline style lost to its !important
                    // rules, which is why every state rendered the same grey.
                    status.dataset.tone = tone;
                };
                const setStripeStatus = (message, tone = "info") => {
                    if (!stripeStatus) return;
                    if (!message) {
                        stripeStatus.hidden = true;
                        stripeStatus.removeAttribute("data-tone");
                        stripeStatus.textContent = "";
                        const clearRail = document.getElementById("wallet-packs-status");
                        if (clearRail) {
                            clearRail.hidden = true;
                            clearRail.removeAttribute("data-tone");
                            clearRail.textContent = "";
                        }
                        return;
                    }
                    stripeStatus.textContent = message;
                    stripeStatus.hidden = false;
                    // A checkout started from the rail must report in the rail;
                    // #currency-stripe-status sits three screens down the page.
                    const railStatus = document.getElementById("wallet-packs-status");
                    if (railStatus) {
                        railStatus.textContent = message;
                        railStatus.hidden = false;
                        railStatus.dataset.tone = tone;
                    }
                    // .form-status[data-tone] is the product's status component;
                    // writing raw hex to inline style lost to its !important
                    // rules, which is why every state rendered the same grey.
                    stripeStatus.dataset.tone = tone;
                };
                const setRobuxStatus = (message, tone = "info") => {
                    if (!robuxStatus) return;
                    if (!message) {
                        robuxStatus.hidden = true;
                        robuxStatus.removeAttribute("data-tone");
                        robuxStatus.textContent = "";
                        return;
                    }
                    robuxStatus.textContent = message;
                    robuxStatus.hidden = false;
                    // .form-status[data-tone] is the product's status component;
                    // writing raw hex to inline style lost to its !important
                    // rules, which is why every state rendered the same grey.
                    robuxStatus.dataset.tone = tone;
                };
                let refreshExperience = async () => {};
                const confirmStripeCheckout = async (sessionId) => {
                    if (!sessionId) return;
                    setStripeStatus("Confirming payment...", "info");
                    try {
                        const response = await fetch("/api/payments/stripe/confirm", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ sessionId }),
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok) {
                            throw new Error(payload?.error || "We couldn't confirm that payment yet. If you were charged, the VinTokens arrive once it clears.");
                        }
                        if (payload?.status && payload.status !== "completed") {
                            throw new Error("Payment is still processing. Try again shortly.");
                        }
                        setStripeStatus("Payment confirmed. Updating your balance...", "success");
                        if (window.VinDevsPurchaseFlash) window.VinDevsPurchaseFlash();
                        await refreshExperience();
                    } catch (error) {
                        setStripeStatus(error?.message || "We couldn't confirm that payment. Nothing was added to your balance yet.", "error");
                    }
                };
                const setConvertStatus = (message, tone = "info") => {
                    if (!convertStatus) return;
                    if (!message) {
                        convertStatus.hidden = true;
                        convertStatus.removeAttribute("data-tone");
                        convertStatus.textContent = "";
                        return;
                    }
                    convertStatus.textContent = message;
                    convertStatus.hidden = false;
                    convertStatus.dataset.tone = tone;
                };

                const findPack = (id) => catalog.find((pack) => pack.id === id) || null;
                const scrollToEl = (el) => {
                    if (el && el.scrollIntoView) {
                        el.scrollIntoView({ behavior: "smooth", block: "center" });
                    }
                };

                // ---- Popup controller (replaces window.confirm + bottom status) ----
                const popEl = document.getElementById("vshop-pop");
                const popCard = popEl ? popEl.querySelector(".vshop-pop__card") : null;
                const popPreview = document.getElementById("vshop-pop-preview");
                const popOrb = document.getElementById("vshop-pop-orb");
                const popTitle = document.getElementById("vshop-pop-title");
                const popBody = document.getElementById("vshop-pop-body");
                const popMeta = document.getElementById("vshop-pop-meta");
                const popMeter = document.getElementById("vshop-pop-meter");
                const popActions = document.getElementById("vshop-pop-actions");
                let popKeyHandler = null;
                let popStarStage = null;
                // What the pointer tilts toward the cursor: the 3D star stage, or
                // the effect sphere's inner plane. { el, max, sphere }.
                let popTilt = null;
                const popReduceMotion =
                    window.matchMedia &&
                    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
                const STAR3D_LAYERS = 10;
                const buildStar3d = () => {
                    const stage = document.createElement("div");
                    stage.className = "vshop-pop__star3d";
                    for (let i = 0; i < STAR3D_LAYERS; i++) {
                        const layer = document.createElement("span");
                        layer.className = "vshop-pop__star-layer";
                        layer.style.setProperty("--i", String(i));
                        stage.appendChild(layer);
                    }
                    const shine = document.createElement("span");
                    shine.className = "vshop-pop__star-shine";
                    stage.appendChild(shine);
                    return stage;
                };

                // Reparent to <body> so position:fixed centers on the viewport even if
                // an ancestor (motion/transform) created a containing block.
                if (popEl && popEl.parentNode !== document.body) {
                    document.body.appendChild(popEl);
                }

                const closePopup = () => {
                    if (!popEl) return;
                    popEl.setAttribute("data-open", "false");
                    popEl.setAttribute("aria-hidden", "true");
                    document.body.removeAttribute("data-modal-open");
                    if (popOrb && window.VinDecoFX && window.VinDecoFX.disposeIn) {
                        window.VinDecoFX.disposeIn(popOrb);
                    }
                    if (popKeyHandler) {
                        document.removeEventListener("keydown", popKeyHandler);
                        popKeyHandler = null;
                    }
                };

                const openPopup = (config) => {
                    if (!popEl) return;
                    const accent = config.accent || "#5fe3c5";
                    if (popCard) popCard.style.setProperty("--vshop-accent", accent);
                    if (popPreview) {
                        if (config.previewBg) {
                            popPreview.hidden = false;
                            popPreview.style.setProperty("--decoration-bg", config.previewBg);
                        } else {
                            popPreview.hidden = true;
                        }
                    }
                    if (popOrb) {
                        // Reset any previous orb content/FX.
                        popStarStage = null;
                        popTilt = null;
                        popOrb.classList.remove(
                            "vshop-pop__orb--star",
                            "vshop-pop__orb--sphere",
                            "vshop-pop__orb--ball",
                            "vshop-pop__orb--leaf",
                            "is-tracking"
                        );
                        popOrb.removeAttribute("data-preview");
                        popOrb.style.removeProperty("--decoration-accent");
                        if (window.VinDecoFX && window.VinDecoFX.disposeIn) {
                            window.VinDecoFX.disposeIn(popOrb);
                        }
                        popOrb.innerHTML = "";

                        const kind = config.previewKind;
                        const hasCustomIcon = config.icon && config.icon !== "★";
                        // Every decoration shows a genuine lit 3D ball (WebGL),
                        // skinned with its own effect. Kinds without a shader of
                        // their own borrow a fitting one so the orb is never a
                        // flat star/circle. "fall" keeps its real autumn leaf.
                        const ORB_FX = {
                            aurora: "aurora",
                            galaxy: "galaxy",
                            ember: "ember",
                            ocean: "ocean",
                            holo: "holo",
                            grid: "grid",
                            terminal: "terminal",
                            arcade: "holo",
                        };
                        const orbKind = kind === "fall" ? "fall" : ORB_FX[kind] || "holo";
                        const ballHtml =
                            orbKind !== "fall" &&
                            window.VinDecoFX &&
                            window.VinDecoFX.buildLayers
                                ? window.VinDecoFX.buildLayers({
                                      preview: orbKind,
                                      accent: config.accent,
                                      shape: "sphere",
                                  })
                                : "";

                        if (hasCustomIcon) {
                            popOrb.textContent = config.icon;
                        } else if (kind === "fall") {
                            // An actual autumn leaf, drifts AND tilts toward the cursor.
                            popOrb.classList.add("vshop-pop__orb--leaf");
                            if (config.accent)
                                popOrb.style.setProperty("--decoration-accent", config.accent);
                            popOrb.innerHTML =
                                '<div class="vshop-pop__leaf-tilt"><span class="vshop-pop__leaf"></span></div>';
                            popTilt = {
                                el: popOrb.querySelector(".vshop-pop__leaf-tilt"),
                                max: 26,
                                self: true,
                                highlight: false,
                            };
                        } else if (ballHtml) {
                            // Real lit 3D ball, the shader renders the sphere
                            // itself (lighting + alpha); the wrapper just parallax-
                            // tilts it toward the cursor.
                            popOrb.classList.add("vshop-pop__orb--ball");
                            popOrb.setAttribute("data-preview", orbKind);
                            if (config.accent)
                                popOrb.style.setProperty("--decoration-accent", config.accent);
                            popOrb.innerHTML =
                                '<div class="vshop-pop__ball-tilt">' + ballHtml + "</div>";
                            if (window.VinDecoFX.mountIn) window.VinDecoFX.mountIn(popOrb);
                            popTilt = {
                                el: popOrb.querySelector(".vshop-pop__ball-tilt"),
                                max: 16,
                                self: true,
                                highlight: true,
                            };
                        } else {
                            // Last-resort fallback (no WebGL): the clean 3D star.
                            popOrb.classList.add("vshop-pop__orb--star");
                            popStarStage = buildStar3d();
                            popOrb.appendChild(popStarStage);
                            popTilt = {
                                el: popStarStage,
                                max: 34,
                                self: false,
                                highlight: false,
                            };
                        }
                    }
                    if (popTitle) popTitle.textContent = config.title || "";
                    if (popBody) popBody.innerHTML = config.body || "";
                    if (popMeta) {
                        const chips = config.chips || [];
                        popMeta.innerHTML = chips
                            .map(
                                (chip) =>
                                    '<div class="vshop-pop__chip" data-tone="' +
                                    (chip.tone || "") +
                                    '"><span>' +
                                    chip.label +
                                    "</span><strong>" +
                                    chip.value +
                                    "</strong></div>"
                            )
                            .join("");
                        popMeta.style.display = chips.length ? "flex" : "none";
                    }
                    if (popMeter) {
                        const bar = popMeter.querySelector("i");
                        if (typeof config.fill === "number") {
                            popMeter.hidden = false;
                            if (bar) bar.style.width = "0%";
                            requestAnimationFrame(() => {
                                if (bar)
                                    bar.style.width =
                                        Math.max(0, Math.min(100, config.fill)) + "%";
                            });
                        } else {
                            popMeter.hidden = true;
                        }
                    }
                    if (popActions) {
                        popActions.innerHTML = "";
                        (config.actions || []).forEach((action) => {
                            const btn = document.createElement("button");
                            btn.type = "button";
                            btn.className =
                                action.variant === "ghost"
                                    ? "ghost-button"
                                    : "apply-button";
                            btn.textContent = action.label;
                            btn.addEventListener("click", () => {
                                if (!action.keepOpen) closePopup();
                                if (typeof action.onClick === "function") action.onClick();
                            });
                            popActions.appendChild(btn);
                        });
                    }
                    popEl.setAttribute("data-open", "true");
                    popEl.setAttribute("aria-hidden", "false");
                    document.body.setAttribute("data-modal-open", "true");
                    popKeyHandler = (event) => {
                        if (event.key === "Escape") closePopup();
                    };
                    document.addEventListener("keydown", popKeyHandler);
                };

                if (popEl) {
                    popEl
                        .querySelectorAll("[data-pop-dismiss]")
                        .forEach((el) => el.addEventListener("click", closePopup));
                }

                // ---- Star / sphere follow the pointer (tilt toward the cursor) ----
                if (popCard && popOrb && !popReduceMotion) {
                    popCard.addEventListener("pointermove", (event) => {
                        if (!popTilt || !popTilt.el) return;
                        const rect = popOrb.getBoundingClientRect();
                        const cx = rect.left + rect.width / 2;
                        const cy = rect.top + rect.height / 2;
                        const nx = Math.max(-1, Math.min(1, (event.clientX - cx) / 130));
                        const ny = Math.max(-1, Math.min(1, (event.clientY - cy) / 130));
                        popOrb.classList.add("is-tracking");
                        const rot =
                            "rotateX(" +
                            -ny * popTilt.max +
                            "deg) rotateY(" +
                            nx * popTilt.max +
                            "deg)";
                        // self elements carry their own perspective; the star
                        // relies on perspective from its orb container.
                        popTilt.el.style.transform =
                            (popTilt.self ? "perspective(620px) " : "") + rot;
                        if (popTilt.highlight) {
                            popOrb.style.setProperty("--hx", 32 + nx * 26 + "%");
                            popOrb.style.setProperty("--hy", 24 + ny * 22 + "%");
                        }
                    });
                    popCard.addEventListener("pointerleave", () => {
                        popOrb.classList.remove("is-tracking");
                        if (popTilt && popTilt.el) popTilt.el.style.transform = "";
                        popOrb.style.removeProperty("--hx");
                        popOrb.style.removeProperty("--hy");
                    });
                }

                // ---- Purchase celebration (shockwave + confetti + branded coins) ----
                // Confetti palettes per decoration kind so the celebration matches
                // what you bought (fire → embers, galaxy → starlight, etc.).
                const FX_CONFETTI = {
                    ember: ["#ff6a00", "#ff9d2e", "#ffd166", "#ff3b30", "#ffe8b0"],
                    galaxy: ["#b595ff", "#7aa2ff", "#e0c3ff", "#5fd0ff", "#ffffff"],
                    aurora: ["#5fe3c5", "#7dffb6", "#9ab9ff", "#b8ffd9", "#ffffff"],
                    ocean: ["#39d7e6", "#7fe0ff", "#3fb6ff", "#bff0ff", "#ffffff"],
                    holo: ["#8ff6ff", "#ba94ff", "#ffc3e8", "#9ab9ff", "#ffffff"],
                    arcade: ["#ff8de8", "#5fd0ff", "#ffe14d", "#ff4d9d", "#ffffff"],
                    terminal: ["#7dffb6", "#5ed69c", "#b8ffd9", "#e8ffe9", "#ffffff"],
                };
                const celebrate = (originEl, coinType, fx) => {
                    const coin = coinType === "vinyls" ? "vinyls" : "vintokens";
                    if (window.VinDevsBalancePulse) window.VinDevsBalancePulse(coin);
                    if (window.VinDevsPurchaseFlash) window.VinDevsPurchaseFlash();
                    const reduce =
                        window.matchMedia &&
                        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
                    if (reduce) return;
                    let ox = window.innerWidth / 2;
                    let oy = window.innerHeight / 2;
                    if (originEl && originEl.getBoundingClientRect) {
                        const rect = originEl.getBoundingClientRect();
                        ox = rect.left + rect.width / 2;
                        oy = rect.top + rect.height / 2;
                    }
                    const fxKind = fx && fx.kind;
                    const leafMode = fxKind === "fall";
                    const accent =
                        (fx && fx.accent) || (coin === "vinyls" ? "#f3c061" : "#5fe3c5");

                    // Shockwave ring
                    const shock = document.createElement("div");
                    shock.className = "vshop-shock";
                    shock.style.left = ox + "px";
                    shock.style.top = oy + "px";
                    shock.style.setProperty("--c", accent);
                    document.body.appendChild(shock);
                    requestAnimationFrame(() => shock.setAttribute("data-run", "true"));
                    setTimeout(() => shock.remove(), 760);

                    // Confetti burst, themed pieces (or pixel leaves for "fall").
                    const colors =
                        (fxKind && FX_CONFETTI[fxKind]) ||
                        ["#5fe3c5", "#f3c061", "#9ab9ff", "#ff8de8", "#b595ff", "#ffffff"];
                    const burst = document.createElement("div");
                    burst.className = "vshop-burst";
                    const count = leafMode ? 26 : 34;
                    for (let i = 0; i < count; i++) {
                        const piece = document.createElement("i");
                        const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
                        const dist = 120 + Math.random() * 190;
                        piece.style.setProperty("--x", ox + "px");
                        piece.style.setProperty("--y", oy + "px");
                        piece.style.setProperty("--dx", Math.cos(angle) * dist + "px");
                        piece.style.setProperty("--dy", Math.sin(angle) * dist - 50 + "px");
                        piece.style.setProperty("--r", Math.random() * 540 - 270 + "deg");
                        piece.style.setProperty("--d", Math.random() * 110 + "ms");
                        if (leafMode) {
                            piece.className = "vshop-leaf";
                            piece.style.backgroundImage =
                                "url('/assets/decorations/fall/leaf-" +
                                ((i % 4) + 1) +
                                ".png')";
                        } else {
                            piece.style.setProperty("--c", colors[i % colors.length]);
                        }
                        burst.appendChild(piece);
                    }
                    document.body.appendChild(burst);
                    requestAnimationFrame(() => burst.setAttribute("data-run", "true"));

                    // Branded coins fly into the matching balance pill
                    const target =
                        document.querySelector("[data-balance='" + coin + "']") ||
                        document.querySelector(".balance-pill--" + coin) ||
                        document.querySelector("[data-balance='vintokens']");
                    if (target && target.getBoundingClientRect) {
                        const tr = target.getBoundingClientRect();
                        const tx = tr.left + tr.width / 2;
                        const ty = tr.top + tr.height / 2;
                        const coinClass = coin === "vinyls" ? "vy-coin" : "vt-coin";
                        for (let i = 0; i < 6; i++) {
                            const c = document.createElement("div");
                            c.className = "vshop-coin " + coinClass;
                            c.style.left = ox + (Math.random() * 30 - 15) + "px";
                            c.style.top = oy + (Math.random() * 20 - 10) + "px";
                            c.style.setProperty("--cdx", tx - ox + "px");
                            c.style.setProperty("--cdy", ty - oy + "px");
                            c.style.animationDelay = i * 65 + "ms";
                            document.body.appendChild(c);
                            requestAnimationFrame(() => c.setAttribute("data-run", "true"));
                            setTimeout(() => c.remove(), 1100 + i * 80);
                        }
                    }
                    setTimeout(() => burst.remove(), 1600);
                };

                // ---- Live phosphor terminal preview (typewriter) ----
                let vtermTimers = [];
                const escapeTerm = (text) =>
                    String(text)
                        .replace(/&/g, "&amp;")
                        .replace(/</g, "&lt;")
                        .replace(/>/g, "&gt;");
                const runTerminal = (body) => {
                    const lines = [
                        { p: "guest@vindevs:~$ ", cmd: "whoami" },
                        { o: "creator" },
                        { p: "guest@vindevs:~$ ", cmd: "deploy --live" },
                        { o: "✓ portfolio deployed" },
                    ];
                    const cursor = '<span class="vterm__cursor"></span>';
                    let committed = "";
                    let li = 0;
                    let ci = 0;
                    const step = () => {
                        if (li >= lines.length) {
                            vtermTimers.push(
                                setTimeout(() => {
                                    committed = "";
                                    li = 0;
                                    ci = 0;
                                    step();
                                }, 2000)
                            );
                            return;
                        }
                        const line = lines[li];
                        if (typeof line.cmd === "string") {
                            if (ci <= line.cmd.length) {
                                const typed = escapeTerm(line.cmd.slice(0, ci));
                                body.innerHTML =
                                    committed +
                                    '<span class="vterm__line"><span class="vterm-p">' +
                                    line.p +
                                    "</span>" +
                                    typed +
                                    cursor +
                                    "</span>";
                                ci++;
                                vtermTimers.push(setTimeout(step, 65 + Math.random() * 70));
                            } else {
                                committed +=
                                    '<span class="vterm__line"><span class="vterm-p">' +
                                    line.p +
                                    "</span>" +
                                    escapeTerm(line.cmd) +
                                    "</span>";
                                li++;
                                ci = 0;
                                vtermTimers.push(setTimeout(step, 240));
                            }
                        } else {
                            committed +=
                                '<span class="vterm__line vterm-o">' +
                                escapeTerm(line.o) +
                                "</span>";
                            body.innerHTML = committed;
                            li++;
                            ci = 0;
                            vtermTimers.push(setTimeout(step, 420));
                        }
                    };
                    step();
                };
                // Scoped to a root: the hero and the shelf both host terminal
                // tiles and re-render independently. The unscoped version
                // cleared every timer on the page and then only restarted the
                // shelf's, which left the hero's terminal frozen.
                const startTerminals = (root) => {
                    const scope = root || sectionsContainer;
                    if (!scope) return;
                    scope.querySelectorAll("[data-vterm]").forEach((body) =>
                        runTerminal(body)
                    );
                };

                const prefillConvert = (vinylsNeeded) => {
                    if (convertInput) {
                        const rounded = Math.max(
                            vinylsRate,
                            Math.ceil(vinylsNeeded / vinylsRate) * vinylsRate
                        );
                        convertInput.value = String(rounded);
                        updateConvertPreview();
                    }
                    scrollToEl(convertForm);
                    if (convertInput) setTimeout(() => convertInput.focus(), 380);
                };

                const openInsufficient = (cost, balance, pack) => {
                    const short = Math.max(0, cost - balance);
                    const fill = cost > 0 ? (balance / cost) * 100 : 0;
                    const vinylsNeeded = short * vinylsRate;
                    openPopup({
                        accent: "#ff7a7a",
                        icon: "✕",
                        title: "Not enough VinTokens",
                        body:
                            (pack
                                ? "<strong>" + pack.label + "</strong> costs "
                                : "This costs ") +
                            "<strong>" +
                            formatNumber(cost) +
                            " VT</strong>, you're <strong>" +
                            formatNumber(short) +
                            " VT</strong> short.",
                        chips: [
                            { label: "You have", value: formatNumber(balance) + " VT" },
                            { label: "Needed", value: formatNumber(cost) + " VT", tone: "short" },
                            { label: "Short by", value: formatNumber(short) + " VT", tone: "short" },
                        ],
                        fill,
                        actions: [
                            {
                                label: "Convert " + formatNumber(vinylsNeeded) + " Vinyls",
                                onClick: () => prefillConvert(vinylsNeeded),
                            },
                            {
                                label: "Get VinTokens",
                                onClick: () => scrollToEl(stripeVinContainer),
                            },
                            { label: "Close", variant: "ghost" },
                        ],
                    });
                };

                const applyDecoration = async (id, scope) => {
                    setStatus("Applying decoration...", "info");
                    try {
                        const response = await fetch("/api/experience/decorations", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "activate", decorationId: id, scope }),
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok) throw new Error(payload?.error || "That decoration didn't apply.");
                        applyExperience(payload.experience);
                        setStatus(scope === "portfolio" ? "Applied to your portfolio." : "Applied to your listings.", "success");
                        await refreshExperience();
                    } catch (error) {
                        setStatus(error?.message || "Couldn't apply that decoration. Try again.", "error");
                    }
                };

                const doPurchaseDecoration = async (id, originEl) => {
                    const pack = findPack(id);
                    setStatus("Buying decoration...", "info");
                    try {
                        const response = await fetch("/api/experience/decorations", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "purchase", decorationId: id }),
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok) {
                            if (response.status === 402 || /enough|insufficient/i.test(payload?.error || "")) {
                                const bal = Number(experience?.vinTokens ?? 0);
                                openInsufficient(pack ? pack.price : bal + 1, bal, pack);
                                setStatus("", "info");
                                return;
                            }
                            throw new Error(payload?.error || "The purchase didn't go through.");
                        }
                        applyExperience(payload.experience);
                        setStatus("", "info");
                        celebrate(originEl, undefined, {
                            kind: pack?.preview,
                            accent: pack?.accent,
                        });
                        openPopup({
                            accent: pack?.accent,
                            previewKind: pack?.preview,
                            title: (pack?.label || "Decoration") + " unlocked",
                            body: "It's yours now. Apply it to your portfolio, your listings, or both.",
                            previewBg: pack?.background,
                            actions: [
                                {
                                    label: "Apply to listings",
                                    onClick: () => applyDecoration(id, "marketplace"),
                                },
                                {
                                    label: "Apply to portfolio",
                                    onClick: () => applyDecoration(id, "portfolio"),
                                },
                                { label: "Done", variant: "ghost" },
                            ],
                        });
                        await refreshExperience();
                    } catch (error) {
                        setStatus(error?.message || "Couldn't complete that purchase. Your VinTokens were not spent.", "error");
                    }
                };

                const requestPurchase = (pack, originEl) => {
                    if (!pack) return;
                    if (!experience) {
                        setStatus("Sign in to buy decorations.", "error");
                        return;
                    }
                    const owned = (experience?.decorations?.inventory || []).includes(pack.id);
                    if (owned) return;
                    if (pack.requiresPremium && !isPremium()) {
                        openPopup({
                            accent: pack.accent,
                            previewKind: pack.preview,
                            title: "Premium decoration",
                            body:
                                "<strong>" +
                                pack.label +
                                "</strong> lives in the Premium vault. Activate Premium to unlock it across VinDevs.",
                            previewBg: pack.background,
                            actions: [
                                {
                                    label: "Get Premium",
                                    onClick: () =>
                                        scrollToEl(
                                            document.getElementById("currency-stripe-premium")
                                        ),
                                },
                                { label: "Maybe later", variant: "ghost" },
                            ],
                        });
                        return;
                    }
                    const balance = Number(experience?.vinTokens ?? 0);
                    if (balance < pack.price) {
                        openInsufficient(pack.price, balance, pack);
                        return;
                    }
                    openPopup({
                        accent: pack.accent,
                        previewKind: pack.preview,
                        title: "Unlock " + pack.label + "?",
                        body: pack.perk || pack.description || "",
                        previewBg: pack.background,
                        chips: [
                            { label: "Price", value: formatNumber(pack.price) + " VT", tone: "good" },
                            {
                                label: "Balance after",
                                value: formatNumber(balance - pack.price) + " VT",
                            },
                        ],
                        actions: [
                            {
                                label: formatNumber(pack.price) + " VT",
                                onClick: () => doPurchaseDecoration(pack.id, originEl),
                            },
                            { label: "Cancel", variant: "ghost" },
                        ],
                    });
                };

                // ---- Live "preview on page" of a decoration via the hero banner ----
                const heroEl = document.querySelector(".shop-hero");
                let previewId = null;
                let heroPreviewLayer = null;
                const clearPreview = () => {
                    if (heroEl) {
                        heroEl.classList.remove("decorated");
                        heroEl.style.removeProperty("--decoration-bg");
                        heroEl.style.removeProperty("--decoration-accent");
                        heroEl.removeAttribute("data-preview-motion");
                    }
                    if (heroPreviewLayer) {
                        getVinFX().disposeIn(heroPreviewLayer);
                        heroPreviewLayer.remove();
                        heroPreviewLayer = null;
                    }
                    document
                        .querySelectorAll('[data-action="preview-live"].previewing')
                        .forEach((btn) => btn.classList.remove("previewing"));
                    previewId = null;
                };
                const togglePreview = (pack, btn) => {
                    if (!pack || !heroEl) return;
                    if (previewId === pack.id) {
                        clearPreview();
                        return;
                    }
                    clearPreview();
                    heroEl.classList.add("decorated");
                    heroEl.style.setProperty("--decoration-bg", pack.background);
                    heroEl.style.setProperty("--decoration-accent", pack.accent);
                    heroEl.setAttribute("data-preview-motion", pack.motion || "drift");
                    // Mount the real animated effect behind the hero content so the
                    // live preview actually shows what the decoration looks like.
                    heroPreviewLayer = document.createElement("div");
                    heroPreviewLayer.className = "hero-decoration-layer";
                    heroPreviewLayer.setAttribute("data-preview", pack.preview || "");
                    heroPreviewLayer.innerHTML = buildPreviewLayers(pack);
                    heroEl.appendChild(heroPreviewLayer);
                    if (pack.preview === "terminal") {
                        const termBody = heroPreviewLayer.querySelector("[data-vterm]");
                        if (termBody) runTerminal(termBody);
                    }
                    mountFxWhenReady(heroPreviewLayer);
                    if (btn) btn.classList.add("previewing");
                    previewId = pack.id;
                    scrollToEl(heroEl);
                };

                // ---- WebGL shader previews (galaxy / aurora / ember / ...) ----
                // Backed by the shared site-wide module (public/ux/shell/decoration-fx.js).
                const getVinFX = () =>
                    window.VinDecoFX || {
                        mountIn: function () {},
                        disposeIn: function () {},
                    };
                // decoration-fx.js loads deferred, so it can land AFTER this
                // script renders the shop. Mounting through this helper retries
                // until the module exists, otherwise every canvas stays blank.
                const mountFxWhenReady = (root) => {
                    if (window.VinDecoFX && window.VinDecoFX.mountIn) {
                        window.VinDecoFX.mountIn(root);
                        return;
                    }
                    let tries = 0;
                    const timer = window.setInterval(() => {
                        tries += 1;
                        if (window.VinDecoFX && window.VinDecoFX.mountIn) {
                            window.clearInterval(timer);
                            window.VinDecoFX.mountIn(root);
                        } else if (tries > 100) {
                            window.clearInterval(timer);
                        }
                    }, 100);
                };

                // Build the bespoke animated effect layers for a decoration's
                // preview (reused by both the shop card and the live hero preview).
                const SHADER_PREVIEWS = {
                    galaxy: true,
                    aurora: true,
                    ember: true,
                    ocean: true,
                    holo: true,
                    grid: true,
                    storm: true,
                    synthwave: true,
                };
                const buildPreviewLayers = (pack) => {
                    const kind = pack && pack.preview;
                    if (kind && SHADER_PREVIEWS[kind]) {
                        let attrs = 'class="fx-canvas" data-fx="' + kind + '"';
                        if (kind === "grid" && pack.accent) {
                            attrs += ' data-accent="' + pack.accent + '"';
                        }
                        return "<canvas " + attrs + "></canvas>";
                    }
                    if (kind === "fall") {
                        let leaves = "";
                        for (let i = 1; i <= 10; i++) {
                            leaves +=
                                '<i class="vfall__leaf vfall__leaf--' +
                                (((i - 1) % 4) + 1) +
                                " vfall__leaf--n" +
                                i +
                                '"></i>';
                        }
                        return (
                            '<div class="vfall">' +
                            '<span class="vfall__haze"></span>' +
                            leaves +
                            "</div>"
                        );
                    }
                    if (kind === "terminal") {
                        return (
                            '<div class="vterm">' +
                            '<div class="vterm__bar"><i></i><i></i><i></i></div>' +
                            '<div class="vterm__body" data-vterm></div>' +
                            "</div>"
                        );
                    }
                    if (kind === "arcade") {
                        return (
                            '<div class="vpong">' +
                            '<span class="vpong__net"></span>' +
                            '<span class="vpong__score">02&nbsp;&nbsp;01</span>' +
                            '<span class="vpong__pad vpong__pad--l"></span>' +
                            '<span class="vpong__pad vpong__pad--r"></span>' +
                            '<span class="vpong__ball"></span>' +
                            "</div>"
                        );
                    }
                    return (
                        '<div class="shop-card-preview__bg"></div>' +
                        '<div class="shop-card-preview__sheen"></div>'
                    );
                };

                const renderPackCard = (pack, state) => {
                    const ownedState = state.owned.includes(pack.id);
                    const active = state.activeMarketplace === pack.id;
                    const activePortfolio = state.activePortfolio === pack.id;
                    const premiumOnly = Boolean(pack.requiresPremium);
                    const locked = premiumOnly && !isPremium();
                    const rarity = resolveRarity(pack);
                    const rarityLabel = rarityLabels[rarity] || "Standard";
                    // The price is the decision, so it is stated once, as a
                    // number. It used to be printed twice per card, as a
                    // "28 VT" chip and again as a "28 VINTOKENS" status pill.
                    // For a premium pack the tier IS the price, so it occupies
                    // the price slot and wears the gold. Saying it again in a
                    // pill beside it is how this card ended up stating
                    // "Premium only" four times.
                    const priceLabel = ownedState
                        ? '<span class="shop-card-price is-owned">Owned</span>'
                        : premiumOnly
                          ? '<span class="shop-card-price is-premium">Included with Premium</span>'
                          : '<span class="shop-card-price"><span class="vt-coin" aria-hidden="true"></span>' +
                            pack.price +
                            " <small>VinTokens</small></span>";
                    // Status only appears when it says something the price and
                    // the buttons do not already say.
                    const statusChip = "";

                    let previewCls = "shop-card-preview";
                    if (pack.preview === "terminal") {
                        previewCls += " shop-card-preview--terminal";
                    } else if (pack.preview === "arcade") {
                        previewCls += " shop-card-preview--arcade";
                    } else if (pack.preview) {
                        previewCls += " shop-card-preview--fx";
                    }
                    const previewStage =
                        '<div class="' +
                        previewCls +
                        '" data-preview="' +
                        (pack.preview || "") +
                        '" role="img" aria-label="' +
                        pack.label +
                        ' preview">' +
                        buildPreviewLayers(pack) +
                        "</div>";

                    // Actions the user cannot take are not rendered. The card
                    // used to ship a permanently disabled primary reading
                    // "Premium only" beside a disabled ghost reading
                    // "Premium only", under a pill reading "Premium only".
                    let actions;
                    if (locked) {
                        actions =
                            '<a class="apply-button" href="/premium">Get Premium</a>' +
                            '<button class="ghost-button" data-action="preview-live" data-id="' +
                            pack.id +
                            '" type="button">Preview</button>';
                    } else if (ownedState) {
                        // A decoration has two independent targets and the API
                        // accepts both. The card used to offer only listings;
                        // "Apply to portfolio" existed solely inside the
                        // one-shot dialog you see once, right after buying.
                        // State rides on aria-pressed, so it does not depend
                        // on colour alone.
                        const toggle = (scope, label, on) =>
                            '<button class="shop-card-target" type="button" data-action="apply-' +
                            scope +
                            '" data-id="' +
                            pack.id +
                            '" aria-pressed="' +
                            (on ? "true" : "false") +
                            '">' +
                            label +
                            "</button>";
                        actions =
                            '<div class="shop-card-targets"><span class="shop-card-targets__label">Apply to</span>' +
                            toggle("portfolio", "Portfolio", activePortfolio) +
                            toggle("marketplace", "Listings", active) +
                            "</div>" +
                            '<button class="ghost-button" data-action="preview-live" data-id="' +
                            pack.id +
                            '" type="button">Preview</button>';
                    } else {
                        actions =
                            '<button class="apply-button" data-action="buy" data-id="' +
                            pack.id +
                            '" type="button">' +
                            (premiumOnly ? "Unlock" : "Buy") +
                            "</button>" +
                            '<button class="ghost-button" data-action="preview-live" data-id="' +
                            pack.id +
                            '" type="button">Preview</button>';
                    }

                    return (
                        // Deliberately NOT .decorated -- that shared class
                        // paints a card's whole frame from --decoration-accent
                        // (render.css .decorated::after), which is right when
                        // the decoration is the user's own applied theme on a
                        // marketplace or portfolio card, and wrong here,
                        // where twelve items for sale would render twelve
                        // competing frame colours. The preview stage below
                        // already shows the artwork.
                        '<article class="shop-card" data-rarity="' +
                        rarity +
                        '" data-preview="' +
                        (pack.preview || "") +
                        // The decoration's own colour reaches the preview
                        // stage and stops there; see public/ux/currency.css.
                        '" style="--decoration-bg:' +
                        pack.background +
                        ';--decoration-accent:' +
                        pack.accent +
                        ';">' +
                        previewStage +
                        '<div class="shop-card-top">' +
                        "<h4>" +
                        pack.label +
                        "</h4>" +
                        "<p>" +
                        pack.description +
                        "</p>" +
                        "</div>" +
                        '<div class="shop-card-meta">' +
                        priceLabel +
                        statusChip +
                        "</div>" +
                        '<div class="shop-card-actions">' +
                        actions +
                        "</div>" +
                        "</article>"
                    );
                };

                const renderSection = (section) => {
                    if (!section?.packs?.length) return "";
                    const cards = section.packs
                        .slice()
                        // Cheapest first. The previous sort ranked by rarity,
                        // which put the dearest item first in every collection
                        // without saying so.
                        .sort((a, b) => (a.price || 0) - (b.price || 0))
                        .map((pack) => renderPackCard(pack, section.state))
                        .join("");

                    return (
                        '<section class="shop-section" data-collection="' +
                        section.id +
                        '">' +
                        '<div class="shop-section-header">' +
                        "<div>" +
                        "<h3>" +
                        section.title +
                        "</h3>" +
                        (section.description ? '<p class="shop-section-subtle">' + section.description + "</p>" : "") +
                        "</div>" +
                        "</div>" +
                        '<div class="shop-grid">' +
                        cards +
                        "</div>" +
                        "</section>"
                    );
                };

                // The rail's inventory summary. Real counts off the same
                // experience payload the cards read, so it cannot drift from
                // them; hidden entirely when signed out rather than showing
                // a decorative "0 of 12".
                const renderOwnedSummary = (owned, activeMarketplace) => {
                    const card = document.getElementById("currency-owned-card");
                    if (!card) return;
                    if (!experience) {
                        card.hidden = true;
                        return;
                    }
                    const countEl = document.getElementById("currency-owned-count");
                    const total = catalog.length;
                    const have = owned.filter((id) => catalog.some((p) => p.id === id)).length;
                    if (countEl) {
                        countEl.textContent = have + " of " + total + " owned";
                    }
                    // Both apply targets are real fields on the profile, so the
                    // rail states both rather than only the marketplace one.
                    const labelFor = (id) => {
                        const pack = catalog.find((p) => p.id === id);
                        return pack ? pack.label : "None";
                    };
                    const pf = document.getElementById("currency-applied-portfolio");
                    const mk = document.getElementById("currency-applied-marketplace");
                    if (pf) pf.textContent = labelFor(experience?.decorations?.activePortfolio);
                    if (mk) mk.textContent = labelFor(activeMarketplace);
                    card.hidden = false;
                };

                // Hero: four live decoration stages. The goods are the imagery,
                // so the hero shows the actual product rather than a rendered
                // object that exists nowhere in the app.
                const renderHeroArt = () => {
                    const art = document.getElementById("shop-hero-art");
                    if (!art) return;
                    const picks = catalog.filter((p) => p.preview).slice(0, 4);
                    if (!picks.length) return;
                    getVinFX().disposeIn(art);
                    art.innerHTML = picks
                        .map(
                            (pack) =>
                                '<div class="shop-hero__tile shop-card-preview shop-card-preview--fx" data-preview="' +
                                (pack.preview || "") +
                                '" style="--decoration-bg:' +
                                pack.background +
                                ';--decoration-accent:' +
                                pack.accent +
                                ';">' +
                                buildPreviewLayers(pack) +
                                "</div>"
                        )
                        .join("");
                    startTerminals(art);
                    mountFxWhenReady(art);
                };

                const renderHeroFacts = () => {
                    const countEl = document.getElementById("shop-fact-count");
                    const fromEl = document.getElementById("shop-fact-from");
                    if (countEl) countEl.textContent = String(catalog.length);
                    const prices = catalog
                        .filter((p) => !p.requiresPremium && Number(p.price) > 0)
                        .map((p) => Number(p.price));
                    if (fromEl && prices.length) {
                        fromEl.textContent = String(Math.min.apply(null, prices));
                    }
                };

                // Compact pack tiles in the rail: the same Stripe packs the
                // main column sells, at rail scale. One source, two densities.
                const renderWalletPacks = () => {
                    const list = document.getElementById("wallet-packs");
                    const card = document.getElementById("wallet-packs-card");
                    if (!list || !card) return;
                    const packs = Array.isArray(stripeCatalog?.vinTokens)
                        ? stripeCatalog.vinTokens.slice(0, 3)
                        : [];
                    if (!packs.length || !stripeEnabled) {
                        card.hidden = true;
                        return;
                    }
                    list.innerHTML = packs
                        .map(
                            (pack) =>
                                "<li>" +
                                '<button type="button" class="wallet-pack" data-stripe-pack="' +
                                pack.id +
                                '" data-stripe-type="vintokens">' +
                                '<span class="wallet-pack__tokens">' +
                                formatNumber(pack.tokens || 0) +
                                "</span>" +
                                '<span class="wallet-pack__unit">' +
                                (pack.badge ? pack.badge : "VinTokens") +
                                "</span>" +
                                '<span class="wallet-pack__price">' +
                                formatUsd(pack.amountUsd || 0) +
                                "</span>" +
                                "</button>" +
                                "</li>"
                        )
                        .join("");
                    card.hidden = false;
                };

                // Section highlighting for the left rail. Plain scroll maths
                // rather than IntersectionObserver so it also resolves on load
                // and after in-page anchor jumps.
                const initShopNav = () => {
                    const links = Array.from(document.querySelectorAll("[data-shop-link]"));
                    if (!links.length) return;
                    const targets = links
                        .map((link) => ({
                            link,
                            el: document.getElementById((link.getAttribute("href") || "").slice(1)),
                        }))
                        .filter((entry) => entry.el);
                    if (!targets.length) return;
                    // Document order, not nav order. The nav groups Premium
                    // under "Shop" (before the wallet links) while the page
                    // renders it after #buy-vintokens, so walking the nav array
                    // meant Premium could never be the last match.
                    targets.sort((a, b) =>
                        a.el.compareDocumentPosition(b.el) &
                        Node.DOCUMENT_POSITION_FOLLOWING
                            ? -1
                            : 1
                    );
                    let queued = false;
                    const sync = () => {
                        queued = false;
                        const line = window.innerHeight * 0.3;
                        let current = targets[0];
                        for (const entry of targets) {
                            if (entry.el.getBoundingClientRect().top <= line) current = entry;
                        }
                        for (const entry of targets) {
                            entry.link.setAttribute(
                                "aria-current",
                                entry === current ? "true" : "false"
                            );
                        }
                    };
                    window.addEventListener(
                        "scroll",
                        () => {
                            if (queued) return;
                            queued = true;
                            window.requestAnimationFrame(sync);
                        },
                        { passive: true }
                    );
                    sync();
                };

                const renderCatalog = () => {
                    if (!sectionsContainer) return;
                    const owned = experience?.decorations?.inventory || [];
                    const activeMarketplace = experience?.decorations?.activeMarketplace || null;
                    const activePortfolio = experience?.decorations?.activePortfolio || null;
                    const state = { owned, activeMarketplace, activePortfolio };
                    renderOwnedSummary(owned, activeMarketplace);
                    const grouped = catalog.reduce((acc, pack) => {
                        const key = pack.collectionId || "standard";
                        if (!acc[key]) acc[key] = [];
                        acc[key].push(pack);
                        return acc;
                    }, {});

                    const sections = [];
                    if (grouped.standard?.length) {
                        sections.push(
                            renderSection({
                                id: "standard",
                                title: "Core styles",
                                description: "Available to everyone. Works on your portfolio and your listings.",
                                tag: "Standard drop",
                                packs: grouped.standard,
                                state,
                            })
                        );
                    }
                    if (grouped.vindevs?.length) {
                        sections.push(
                            renderSection({
                                id: "vindevs",
                                title: "VinDevs collection",
                                description: "Only sold while you are in the VinDevs server.",
                                tag: "Featured",
                                packs: grouped.vindevs,
                                state,
                            })
                        );
                    }
                    if (grouped.premium?.length) {
                        sections.push(
                            renderSection({
                                id: "premium",
                                title: "Premium themes",
                                description: "Included with a Premium subscription instead of bought with VinTokens.",
                                tag: "Premium vault",
                                packs: grouped.premium,
                                state,
                            })
                        );
                    }

                    getVinFX().disposeIn(sectionsContainer);
                    sectionsContainer.innerHTML = sections.join("");
                    startTerminals(sectionsContainer);
                    mountFxWhenReady(sectionsContainer);
                };

                // One checkout card, shared by Stripe and Robux. The money is
                // the largest thing on it; it used to be rendered with the
                // component named "status" at 11px uppercase grey.
                const renderBuyCard = ({ title, body, price, grant, note, badge, button }) =>
                    '<article class="buy-card">' +
                    "<h4>" +
                    title +
                    "</h4>" +
                    (badge ? '<span class="buy-card-badge">' + badge + "</span>" : "") +
                    (body ? "<p>" + body + "</p>" : "") +
                    '<div class="buy-card-price"><strong>' +
                    price +
                    "</strong>" +
                    (grant ? '<span class="buy-card-grant">' + grant + "</span>" : "") +
                    "</div>" +
                    (note ? '<p class="currency-note">' + note + "</p>" : "") +
                    button +
                    "</article>";

                const renderStripePack = (pack, type) => {
                    const grant =
                        type === "vintokens"
                            ? "for " + formatNumber(pack.tokens || 0) + " VinTokens"
                            : "for " + (pack.days || 0) + " days";
                    const actionLabel =
                        type === "premium"
                            ? isPremium()
                                ? "Extend Premium"
                                : "Get Premium"
                            : "Buy";
                    const disabled = stripeEnabled ? "" : " disabled";
                    return renderBuyCard({
                        title: pack.label,
                        body: pack.description || "",
                        price: formatUsd(pack.amountUsd || 0),
                        grant,
                        note: stripeEnabled ? "" : "Card checkout is switched off right now.",
                        badge: pack.badge || "",
                        button:
                            '<button class="apply-button" type="button" data-stripe-pack="' +
                            pack.id +
                            '" data-stripe-type="' +
                            type +
                            '"' +
                            disabled +
                            ">" +
                            actionLabel +
                            "</button>",
                    });
                };

                const renderStripeCatalog = () => {
                    if (!stripeVinContainer && !stripePremiumContainer) return;
                    const vinPacks = Array.isArray(stripeCatalog?.vinTokens)
                        ? stripeCatalog.vinTokens
                        : [];
                    const premiumPacks = Array.isArray(stripeCatalog?.premium)
                        ? stripeCatalog.premium
                        : [];
                    if (stripeVinContainer) {
                        stripeVinContainer.innerHTML = vinPacks
                            .map((pack) => renderStripePack(pack, "vintokens"))
                            .join("");
                    }
                    if (stripePremiumContainer) {
                        stripePremiumContainer.innerHTML = premiumPacks
                            .map((pack) => renderStripePack(pack, "premium"))
                            .join("");
                    }
                };

                const renderRobuxPack = (pack) => {
                    const tax = pack?.tax || {};
                    const base = Number(tax.baseRobux || 0);
                    const marketTax = Number(tax.marketplaceTaxRobux || 0);
                    const devexTax = Number(tax.devexTaxRobux || 0);
                    const total = Number(tax.totalRobux || 0);
                    const disabled = robuxEnabled ? "" : " disabled";
                    // A row, not a third grid of price cards. Robux is the
                    // secondary and dearer path; rendering it identically to
                    // card checkout made two different offers look equal.
                    return (
                        '<li class="buy-row">' +
                        '<span class="buy-row__grant">' +
                        formatNumber(pack?.tokens || 0) +
                        " <small>VinTokens</small></span>" +
                        '<span class="buy-row__price">' +
                        formatNumber(total) +
                        " <small>Robux</small></span>" +
                        '<span class="buy-row__note">' +
                        formatNumber(base) +
                        " base, " +
                        formatNumber(marketTax) +
                        " marketplace tax, " +
                        formatNumber(devexTax) +
                        " DevEx tax</span>" +
                        '<button class="ghost-button" type="button" data-robux-pack="' +
                        pack.id +
                        '"' +
                        disabled +
                        ">Buy</button>" +
                        "</li>"
                    );
                };

                const renderRobuxCatalog = () => {
                    if (!robuxContainer) return;
                    const packs = Array.isArray(robuxCatalog) ? robuxCatalog : [];
                    if (!packs.length) {
                        robuxContainer.innerHTML =
                            '<p class="subtle">Robux VinToken packs are not configured yet.</p>';
                        return;
                    }
                    robuxContainer.innerHTML = packs.map((pack) => renderRobuxPack(pack)).join("");
                };

                const applyExperience = (exp) => {
                    experience = exp;
                    if (statVin) statVin.textContent = formatNumber(exp?.vinTokens ?? 0);
                    if (statVinyls) statVinyls.textContent = formatNumber(exp?.vinyls ?? 0);
                    if (hypeButton) {
                        const unlocked = Boolean(exp?.hype?.unlocked);
                        const cost = exp?.hype?.cost ?? ${HYPE_UNLOCK_COST};
                        hypeButton.disabled = unlocked;
                        hypeButton.textContent = unlocked ? "${HYPE_MODE_NAME} unlocked" : "Unlock ${HYPE_MODE_NAME} (" + cost + " VinTokens)";
                    }
                    renderCatalog();
                    renderStripeCatalog();
                    renderRobuxCatalog();
                };

                const updateConvertPreview = () => {
                    if (!convertPreview) return;
                    const amount = convertInput ? Number(convertInput.value) : NaN;
                    if (!Number.isFinite(amount) || amount <= 0) {
                        convertPreview.textContent = "Trade " + vinylsRate + " Vinyls → 1 VinToken";
                        return;
                    }
                    const tokens = Math.floor(amount / vinylsRate);
                    if (tokens <= 0) {
                        convertPreview.textContent = "Need " + vinylsRate + " Vinyls for 1 VinToken";
                        return;
                    }
                    const spend = tokens * vinylsRate;
                    convertPreview.textContent = "Trade " + spend + " Vinyls → " + tokens + " VinToken" + (tokens === 1 ? "" : "s");
                };

                const urlParams = new URLSearchParams(window.location.search);
                const stripeSessionId = urlParams.get("session_id");

                if (!stripeEnabled) {
                    setStripeStatus("Card checkout is switched off right now. Robux checkout still works, or email billing@vindevs.xyz.", "error");
                } else if (paymentState === "success") {
                    setStripeStatus("Payment received. Confirming receipt...", "success");
                    if (stripeSessionId) {
                        confirmStripeCheckout(stripeSessionId);
                    }
                } else if (paymentState === "cancel") {
                    setStripeStatus("Checkout canceled. No charges were made.", "error");
                }

                renderStripeCatalog();
                renderRobuxCatalog();
                if (!robuxEnabled) {
                    setRobuxStatus("Robux checkout is switched off right now. Card checkout still works.", "error");
                }

                if (!experience) {
                    setStatus("Sign in to buy decorations or unlock ${HYPE_MODE_NAME}.", "error");
                    if (hypeButton) hypeButton.disabled = true;
                    if (sectionsContainer) {
                        sectionsContainer.innerHTML = '<p class="subtle">Sign in to see your balance and buy decorations.</p>';
                    }
                    return;
                }

                refreshExperience = async () => {
                    try {
                        const response = await fetch("/api/experience");
                        const payload = await response.json().catch(() => null);
                        if (payload?.experience) {
                            applyExperience(payload.experience);
                            if (window.refreshVinDevsExperience) window.refreshVinDevsExperience();
                        }
                    } catch (error) {
                        // ignore
                    }
                };

                if (convertInput) {
                    convertInput.addEventListener("input", updateConvertPreview);
                }
                updateConvertPreview();

                if (convertForm) {
                    convertForm.addEventListener("submit", async (event) => {
                        event.preventDefault();
                        if (!convertInput) return;
                        const amount = Number(convertInput.value);
                        if (!Number.isFinite(amount) || amount <= 0) {
                            setConvertStatus("Enter a Vinyls amount to trade.", "error");
                            return;
                        }
                        setConvertStatus("Converting Vinyls...", "info");
                        try {
                            const response = await fetch("/api/experience/vinyls", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ amount }),
                            });
                            const payload = await response.json().catch(() => null);
                            if (!response.ok) {
                                throw new Error(payload?.error || "Couldn't trade those Vinyls. Your balance is unchanged.");
                            }
                            if (experience) {
                                experience = {
                                    ...experience,
                                    vinTokens: payload?.vinTokens ?? experience.vinTokens,
                                    vinyls: payload?.vinyls ?? experience.vinyls,
                                };
                                applyExperience(experience);
                            }
                            setConvertStatus(
                                "Converted " +
                                    (payload?.vinylsSpent ?? amount) +
                                    " Vinyls into " +
                                    (payload?.vinTokensAdded ?? 0) +
                                    " VinToken" +
                                    ((payload?.vinTokensAdded ?? 0) === 1 ? "" : "s") +
                                    ".",
                                "success"
                            );
                            if (window.VinDevsBalancePulse) {
                                window.VinDevsBalancePulse("vinyls");
                                window.VinDevsBalancePulse("vintokens");
                            }
                            if (window.VinDevsPurchaseFlash) window.VinDevsPurchaseFlash();
                            await refreshExperience();
                            convertInput.value = "";
                            updateConvertPreview();
                        } catch (error) {
                            setConvertStatus(
                                error?.message || "Couldn't trade those Vinyls. Your balance is unchanged.",
                                "error"
                            );
                        }
                    });
                }

                if (hypeButton) {
                    const runHypeUnlock = async (originEl) => {
                        setStatus("Unlocking ${HYPE_MODE_NAME}...", "info");
                        try {
                            const response = await fetch("/api/experience/hype", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ action: "unlock" }),
                            });
                            const payload = await response.json().catch(() => null);
                            if (!response.ok) {
                                const cost = Number(experience?.hype?.cost ?? ${HYPE_UNLOCK_COST});
                                const bal = Number(experience?.vinTokens ?? 0);
                                if (response.status === 402 || bal < cost || /enough|insufficient/i.test(payload?.error || "")) {
                                    openInsufficient(cost, bal, { label: "${HYPE_MODE_NAME}" });
                                    setStatus("", "info");
                                    return;
                                }
                                throw new Error(payload?.error || "${HYPE_MODE_NAME} didn't unlock.");
                            }
                            applyExperience(payload.experience);
                            setStatus("", "info");
                            celebrate(originEl);
                            openPopup({
                                accent: "#9ff2dc",
                                icon: "✓",
                                title: "${HYPE_MODE_NAME} unlocked",
                                body: "Custom skins and animated backgrounds are now live across VinDevs.",
                                actions: [{ label: "Nice", variant: "ghost" }],
                            });
                            await refreshExperience();
                        } catch (error) {
                            setStatus(error?.message || "Couldn't unlock ${HYPE_MODE_NAME}. Your VinTokens were not spent.", "error");
                        }
                    };
                    hypeButton.addEventListener("click", () => {
                        const cost = Number(experience?.hype?.cost ?? ${HYPE_UNLOCK_COST});
                        const bal = Number(experience?.vinTokens ?? 0);
                        if (bal < cost) {
                            openInsufficient(cost, bal, { label: "${HYPE_MODE_NAME}" });
                            return;
                        }
                        openPopup({
                            accent: "#9ff2dc",
                            icon: "★",
                            title: "Unlock ${HYPE_MODE_NAME}?",
                            previewBg: "linear-gradient(135deg, #9ff2dc, #6a8bff 52%, #c98bff)",
                            body:
                                "Skin the entire site to your taste, your picks follow you everywhere you appear on VinDevs." +
                                "<span class='vshop-pop__perks'>" +
                                "<span>Curated skins &amp; accent themes</span>" +
                                "<span>Animated background patterns</span>" +
                                "<span>One unlock, switch styles anytime</span>" +
                                "</span>",
                            chips: [
                                { label: "Cost", value: formatNumber(cost) + " VT", tone: "good" },
                                { label: "Balance after", value: formatNumber(bal - cost) + " VT" },
                            ],
                            actions: [
                                {
                                    label: formatNumber(cost) + " VT",
                                    onClick: () => runHypeUnlock(hypeButton),
                                },
                                { label: "Cancel", variant: "ghost" },
                            ],
                        });
                    });
                }

                const handleStripeCheckout = async (packId, button) => {
                    if (!stripeEnabled) {
                        setStripeStatus("Card checkout is switched off right now. Robux checkout still works, or email billing@vindevs.xyz.", "error");
                        return;
                    }
                    if (!experience) {
                        setStripeStatus("Sign in to purchase with Stripe.", "error");
                        return;
                    }
                    setStripeStatus("Starting Stripe checkout...", "info");
                    if (button) button.disabled = true;
                    try {
                        const response = await fetch("/api/payments/stripe/checkout", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ packId }),
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok) {
                            throw new Error(payload?.error || "Couldn't open card checkout. You have not been charged.");
                        }
                        if (!payload?.url) {
                            throw new Error("Stripe checkout did not return a URL.");
                        }
                        window.location.assign(payload.url);
                    } catch (error) {
                        setStripeStatus(error?.message || "Card checkout didn't open. You have not been charged.", "error");
                        if (button) button.disabled = false;
                    }
                };

                const handleRobuxCheckout = async (packId, button) => {
                    if (!robuxEnabled) {
                        setRobuxStatus("Robux checkout is switched off right now. Card checkout still works.", "error");
                        return;
                    }
                    if (!experience) {
                        setRobuxStatus("Sign in to purchase with Robux.", "error");
                        return;
                    }
                    setRobuxStatus("Creating Robux checkout...", "info");
                    if (button) button.disabled = true;
                    try {
                        const response = await fetch("/api/payments/robux/checkout", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ packId }),
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok) {
                            throw new Error(payload?.error || "Couldn't open Robux checkout. You have not been charged.");
                        }
                        if (!payload?.purchaseUrl) {
                            throw new Error("Robux checkout did not return a URL.");
                        }
                        const robuxLabel =
                            Number.isFinite(payload.requiredRobux)
                                ? payload.requiredRobux.toLocaleString("en-US") + " Robux"
                                : "Robux";
                        setRobuxStatus(
                            "Checkout prepared (" +
                                robuxLabel +
                                "). Complete the purchase in Roblox. VinTokens are credited automatically after receipt verification.",
                            "success"
                        );
                        const popup = window.open(payload.purchaseUrl, "_blank", "noopener");
                        if (!popup) {
                            window.location.assign(payload.purchaseUrl);
                        }
                    } catch (error) {
                        setRobuxStatus(error?.message || "Robux checkout didn't open. You have not been charged.", "error");
                    } finally {
                        if (button) button.disabled = false;
                    }
                };

                const stripeClickHandler = (event) => {
                    const target = event.target;
                    if (!(target instanceof HTMLElement)) return;
                    const button = target.closest("[data-stripe-pack]");
                    if (!(button instanceof HTMLElement)) return;
                    const packId = button.getAttribute("data-stripe-pack");
                    if (!packId) return;
                    handleStripeCheckout(packId, button);
                };

                if (stripeVinContainer) {
                    stripeVinContainer.addEventListener("click", stripeClickHandler);
                }
                if (stripePremiumContainer) {
                    stripePremiumContainer.addEventListener("click", stripeClickHandler);
                }
                const walletPacksEl = document.getElementById("wallet-packs");
                if (walletPacksEl) {
                    // Same handler as the full-size cards: the rail tiles are a
                    // second density of one component, not a second checkout.
                    walletPacksEl.addEventListener("click", stripeClickHandler);
                }
                if (robuxContainer) {
                    robuxContainer.addEventListener("click", (event) => {
                        const target = event.target;
                        if (!(target instanceof HTMLElement)) return;
                        const button = target.closest("[data-robux-pack]");
                        if (!(button instanceof HTMLElement)) return;
                        const packId = button.getAttribute("data-robux-pack");
                        if (!packId) return;
                        handleRobuxCheckout(packId, button);
                    });
                }

                if (sectionsContainer) {
                    sectionsContainer.addEventListener("click", (event) => {
                        const target = event.target;
                        if (!(target instanceof HTMLElement)) return;
                        const trigger = target.closest("[data-action][data-id]");
                        if (!(trigger instanceof HTMLElement)) return;
                        const action = trigger.getAttribute("data-action");
                        const id = trigger.getAttribute("data-id");
                        if (!action || !id) return;
                        const pack = findPack(id);
                        if (action === "buy") {
                            requestPurchase(pack, trigger);
                        } else if (action === "preview-live") {
                            togglePreview(pack, trigger);
                        } else if (action === "apply-marketplace") {
                            applyDecoration(id, "marketplace");
                        } else if (action === "apply-portfolio") {
                            applyDecoration(id, "portfolio");
                        }
                    });
                }

                renderCatalog();
                renderStripeCatalog();
                renderRobuxCatalog();
                renderHeroArt();
                renderHeroFacts();
                renderWalletPacks();
                initShopNav();
            })();
        </script>
    `;

    const chrome = data.experienceChrome;

    return res.send(
        renderPage({
            ...shell,
            body,
            experienceFlags: chrome
                ? {
                      hypeEnabled: chrome.hypeEnabled,
                      marketplaceDecoration: chrome.marketplaceDecoration,
                      portfolioDecoration: chrome.portfolioDecoration,
                      premiumActive: chrome.premiumActive,
                      premiumExpiresAt: chrome.premiumExpiresAt,
                  }
                : undefined,
            experienceBalances: chrome ? chrome.balances : undefined,
        })
    );
}
