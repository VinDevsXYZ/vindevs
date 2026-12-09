import type { Request, Response } from "express";
import {
    escapeHtml,
    renderButton,
    renderCard,
    renderCardGrid,
    renderHero,
    renderPage,
    renderSection,
} from "@utils/render";
import { resolvePromotionStatusLabel } from "@/services/PromotedGamesService";
import { buildViewContext } from "@/views/_context";
import {
    load as loadPromotedGamesView,
    type PromotedGamesViewData,
} from "@/views/promoted-games";
import {
    PROMOTION_TIER_KEYS,
    PROMOTION_TIERS,
} from "@/services/Payments/promotionTiers";

/** Bump when `public/ux/pages/promotions.js` changes; the shell has no watcher. */
const PROMOTIONS_SCRIPT_VERSION = "20260812-b";

/**
 * A date on the line that tells a buyer when they are next charged.
 *
 * `toLocaleDateString` with no timeZone resolves against the *server's* zone, so
 * a subscription renewing at 00:30 UTC rendered as the following day for anyone
 * west of it. The ISO value goes in the attribute for machines. The visible text
 * is the product's en-US short date, formatted in UTC so it does not shift with
 * wherever the server happens to run.
 */
const renderDate = (value: Date | string | null | undefined) => {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return `<time datetime="${escapeHtml(date.toISOString())}">${escapeHtml(
        date.toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
            timeZone: "UTC",
        }),
    )}</time>`;
};

/**
 * Deliberately does not print "0" for a missing figure.
 *
 * The shared helper returns "0", which here would state that somebody's game has
 * zero visits. That is a false statement rather than a missing one. "Unknown" is
 * used instead of a dash because a lone dash in a `<dd>` is announced as an
 * empty value, which would hide the one case this handles honestly.
 */
const formatNumber = (value: number | null | undefined) =>
    typeof value === "number" && Number.isFinite(value)
        ? value.toLocaleString("en-US")
        : "Unknown";

const CATEGORY_OPTIONS = [
    { key: "game", label: "Roblox game" },
    { key: "website", label: "Website" },
    { key: "other", label: "Other launch" },
];

/**
 * The hint under the link field.
 *
 * Byte-identical to the string `syncCategoryCopy()` writes for the game
 * category, because that function runs unconditionally on load and overwrites
 * this element. Any other wording here is a flicker plus a second copy to keep
 * in step.
 */
const GAME_URL_HINT =
    "Paste a Roblox game link. We read its stats before opening checkout.";

const renderThumbnail = (promo: {
    thumbnailUrl?: string | null;
    gameName?: string | null;
}) =>
    promo.thumbnailUrl
        ? `<div class="promo-card-media">
                <img src="${escapeHtml(promo.thumbnailUrl)}" alt="" width="768" height="432" loading="lazy" />
           </div>`
        : `<div class="promo-card-media promo-card-media--placeholder">
                <span aria-hidden="true">▤</span>
                <span>Thumbnail unavailable</span>
           </div>`;

const renderRobloxLink = (placeId: number | string, tone: "primary" | "ghost") =>
    renderButton({
        label: "Open on Roblox",
        href: `https://www.roblox.com/games/${encodeURIComponent(String(placeId))}`,
        tone,
        size: "sm",
        // These are links the site is paid to display. Emitting them as plain
        // followed links is what Google's link-spam policy is about, and the
        // exposure lands on the whole domain rather than this page.
        attributes: { rel: "sponsored noopener" },
    });

type PromotionRow = PromotedGamesViewData["activePromotions"][number];

const renderPromotionCard = (promo: PromotionRow) =>
    renderCard({
        title: promo.gameName ?? "Roblox game",
        subtitle: promo.creatorName ? `by ${promo.creatorName}` : "Promoted game",
        body: `
            <div class="promo-card-body">
                ${renderThumbnail(promo)}
                <dl class="promo-card-details">
                    <div><dt>Playing now</dt><dd>${escapeHtml(formatNumber(promo.activePlayers))}</dd></div>
                    <div><dt>Visits</dt><dd>${escapeHtml(formatNumber(promo.visits))}</dd></div>
                    <div><dt>Favorites</dt><dd>${escapeHtml(formatNumber(promo.favorites))}</dd></div>
                </dl>
            </div>
        `,
        actions: [renderRobloxLink(promo.placeId, "primary")],
        className: "promo-card promo-card-game",
    });

const renderOwnerPromotionCard = (promo: PromotionRow) => {
    const statusLabel = resolvePromotionStatusLabel(promo.status);
    const cancelDate = renderDate(promo.cancelledAt);
    const expiryDate = renderDate(promo.expiresAt);
    const startedDate = renderDate(promo.activatedAt ?? promo.createdAt);
    const refreshedDate = renderDate(promo.statsFetchedAt);

    // "Active" used to be the fallback for every status that was not cancelled
    // or expired, including PENDING_PAYMENT, which is the state a row is created
    // in. The card subtitle said "Pending payment" while the body below it said
    // "Billing: Active" about a card that had never been charged.
    //
    // Nothing in this codebase calls Stripe's pause_collection, and the webhook
    // maps past_due and unpaid onto PAUSED, so in practice a PAUSED row is a
    // failed renewal. loadPromotionViews lists ACTIVE only, so it has also come
    // off the page, which is the part the owner cannot see from anywhere else.
    const billingLabel =
        promo.status === "CANCELLED" || promo.status === "EXPIRED"
            ? `Ended${cancelDate || expiryDate ? ` on ${cancelDate ?? expiryDate}` : ""}`
            : promo.status === "PENDING_PAYMENT"
              ? "Not charged. Checkout was not completed."
              : promo.status === "PAUSED"
                ? "Renewal not collected. The promotion is off the page until the charge succeeds."
                : cancelDate
                  ? `Cancels on ${cancelDate}`
                  : expiryDate
                    ? `Renews on ${expiryDate}`
                    : promo.status === "ACTIVE"
                      ? "Active"
                      : statusLabel;

    const canCancel =
        Boolean(promo.stripeSubscriptionId) &&
        (promo.status === "ACTIVE" || promo.status === "PAUSED") &&
        !promo.cancelledAt;

    const actions = [renderRobloxLink(promo.placeId, "ghost")];
    if (promo.stripeSubscriptionId) {
        actions.push(
            renderButton({
                label: promo.cancelledAt ? "Cancellation scheduled" : "Cancel subscription",
                tone: "danger",
                size: "sm",
                type: "button",
                attributes: {
                    "data-promo-cancel": "true",
                    "data-promo-id": promo.id,
                    disabled: !canCancel,
                    // buildAttributes drops a `false` and emits a bare token for
                    // `true`, so a boolean here produced `aria-disabled=""` or
                    // nothing at all. ARIA wants the string.
                    "aria-disabled": canCancel ? "false" : "true",
                },
            }),
        );
    }

    return renderCard({
        title: promo.gameName ?? "Roblox game",
        subtitle: statusLabel,
        body: `
            <div class="promo-card-body">
                ${renderThumbnail(promo)}
                <dl class="promo-card-details">
                    <div><dt>Playing now</dt><dd>${escapeHtml(formatNumber(promo.activePlayers))}</dd></div>
                    <div><dt>Visits</dt><dd>${escapeHtml(formatNumber(promo.visits))}</dd></div>
                    <div><dt>Billing</dt><dd>${billingLabel}</dd></div>
                    <div><dt>Started</dt><dd>${startedDate ?? "Not started"}</dd></div>
                    <div><dt>Stats checked</dt><dd>${refreshedDate ?? "Not yet"}</dd></div>
                </dl>
            </div>
        `,
        actions,
        className: "promo-card promo-card-game",
    });
};

export async function GET(req: Request, res: Response) {
    // Reads and the offer-availability rule live in
    // src/views/promoted-games/index.ts.
    const view = await loadPromotedGamesView(buildViewContext(req));
    if (view.kind !== "view") {
        return res.status(500).send("Promotions are unavailable.");
    }
    const { shell } = view.envelope;
    const {
        activePromotions: activePromos,
        ownedPromotions: ownerPromos,
        paidPromotionSellable,
    } = view.envelope.data;
    const session = shell.sessionUser ? { user: shell.sessionUser } : null;

    const hero = renderHero({
        title: "List your Roblox game on the VinDevs promotions page",
        description:
            "A paid listing on this page showing the player count, visits, and favorites Roblox reports for your game. Websites and other launches are not listed here yet. Those go to staff as a request.",
        actions: [
            session
                ? renderButton({
                      label: "Start a promotion",
                      tone: "primary",
                      size: "sm",
                      type: "button",
                      // Was href="#promotion-checkout-form", a fragment whose
                      // target lives inside a hidden panel, so it scrolled
                      // nowhere for signed-in users and did not exist at all for
                      // signed-out ones.
                      attributes: { "data-promo-tab-target": "start" },
                  })
                : renderButton({
                      label: "Sign in to start a promotion",
                      href: "/login/start?next=/promoted-games",
                      tone: "primary",
                      size: "sm",
                  }),
        ],
        tone: "surface",
    });

    const overviewSection = renderSection({
        title: "Active promotions",
        subtitle:
            "Player counts are read from Roblox when this page loads, at most once every 5 minutes.",
        body: activePromos.length
            ? renderCardGrid(activePromos.map(renderPromotionCard), "tight-grid")
            : `<div class="builder-empty">${
                  paidPromotionSellable
                      ? "No promotions are running yet. A promotion appears here as soon as its first payment goes through."
                      : "No promotions are running yet, and none can be bought right now. Paid promotions are paused until we can report impressions and clicks."
              }</div>`,
        tone: "surface",
    });

    // The three tiers differ in exactly one way: how often you are billed. There
    // are no per-tier features to list, so none are invented here. The price is
    // rendered whether or not the offer is sellable, the banner and the
    // disabled radios already carry the fact that it cannot be bought, and
    // withholding the price would withhold the only thing that distinguishes
    // one card from another.
    const tierMarkup = PROMOTION_TIER_KEYS.map((key) => {
        const tier = PROMOTION_TIERS[key];
        const inputId = `promotion-tier-${key}`;
        return `
            <label class="promotion-tier-card${
                paidPromotionSellable ? "" : " promotion-tier-card--unavailable"
            }" for="${inputId}">
                <input
                    type="radio"
                    id="${inputId}"
                    name="tier"
                    value="${escapeHtml(key)}"
                    aria-label="${escapeHtml(`${tier.label}, ${tier.priceLabel} ${tier.cadenceLabel}`)}"
                    ${key === "weekly" ? "checked" : ""}
                    ${paidPromotionSellable ? "" : "disabled"}
                />
                <span class="promotion-tier-radio" aria-hidden="true"></span>
                <span class="promotion-tier-head">
                    <strong>${escapeHtml(tier.label)}</strong>
                </span>
                <span class="promotion-tier-price">
                    <b>${escapeHtml(tier.priceLabel)}</b>
                    <small>${escapeHtml(tier.cadenceLabel)}</small>
                </span>
            </label>
        `;
    }).join("");

    const categoryMarkup = CATEGORY_OPTIONS.map(
        (category) => `
            <label class="promotion-category-pill">
                <input type="radio" name="category" value="${escapeHtml(category.key)}" ${
                    category.key === "game" ? "checked" : ""
                } />
                <span>${escapeHtml(category.label)}</span>
            </label>
        `,
    ).join("");

    const whatYouGet = `
        <div class="promotion-stats-grid">
            <div>
                <span>Where it appears</span>
                <strong>The promotions page, nine most recent first</strong>
            </div>
            <div>
                <span>What is shown</span>
                <strong>Player count, visits, and favorites, refreshed when the page loads</strong>
            </div>
            <div>
                <span>Review</span>
                <strong>A staff ticket opens for every request</strong>
            </div>
        </div>
    `;

    // The pause gates the paid game path only. checkout.ts calls
    // assertOfferSellable when category === "game"; a website request still
    // works and takes no money, so a blanket "not available" would stop a buyer
    // from using the path that does work.
    const pausedBanner = paidPromotionSellable
        ? ""
        : `<p class="form-status" data-tone="info">Paid promotions for Roblox games are paused, so nothing can be bought here right now. Websites and other launches still go to staff for review.</p>`;

    const promotionForm = session
        ? `
            <form
                id="promotion-checkout-form"
                class="builder-form promotion-builder"
                data-promo-paused="${paidPromotionSellable ? "false" : "true"}"
                novalidate
            >
                <fieldset class="promotion-tier-grid">
                    <legend class="vd-visually-hidden">Billing interval</legend>
                    ${tierMarkup}
                </fieldset>
                <p class="subtle">
                    Promotions are subscriptions. They renew at the interval shown until you
                    cancel them under &ldquo;Your promotions&rdquo;. Cancelling stops the next
                    charge. The promotion stays listed until the period you have already paid
                    for ends, and that period is not refunded.
                </p>
                <fieldset class="promotion-category-row">
                    <legend class="vd-visually-hidden">What are you promoting?</legend>
                    ${categoryMarkup}
                </fieldset>
                ${whatYouGet}
                <label for="promotion-title-input">
                    <span>Promotion title</span>
                    <input
                        type="text"
                        id="promotion-title-input"
                        name="promotionTitle"
                        placeholder="Project, game, site, or launch name"
                        maxlength="120"
                    />
                </label>
                <label for="promotion-url-input">
                    <span>Link</span>
                    <input
                        type="url"
                        id="promotion-url-input"
                        name="promotionUrl"
                        placeholder="https://www.roblox.com/games/PLACEID/your-game"
                        aria-describedby="promotion-url-hint"
                        required
                    />
                    <small id="promotion-url-hint" data-promo-url-hint>${GAME_URL_HINT}</small>
                </label>
                <label for="promotion-notes-input">
                    <span>Notes for staff</span>
                    <textarea
                        id="promotion-notes-input"
                        name="notes"
                        rows="4"
                        maxlength="2000"
                        placeholder="Audience, launch date, goals, or a Discord invite."
                    ></textarea>
                </label>
                <div class="form-actions">
                    <button class="apply-button" type="submit" data-promo-submit${
                        paidPromotionSellable ? "" : " disabled"
                    }>${
                        paidPromotionSellable ? "Go to checkout" : "Paid promotions are paused"
                    }</button>
                </div>
            </form>
        `
        : `
            <div class="panel promotion-signin-panel">
                <p class="subtle">Sign in to start a promotion.</p>
                ${renderButton({
                    label: "Sign in",
                    href: "/login/start?next=/promoted-games",
                    tone: "primary",
                })}
            </div>
        `;

    const ownerSection = session
        ? `
            <section class="section-block">
                <h2>Your promotions</h2>
                ${
                    ownerPromos.length
                        ? renderCardGrid(ownerPromos.map(renderOwnerPromotionCard), "tight-grid")
                        : `<div class="builder-empty">No promotions yet. Anything you start appears here with its status and billing dates, including a checkout you did not finish.</div>`
                }
            </section>
        `
        : "";

    const startPanel = `
        <div
            class="guild-setup-panel"
            id="promo-panel-start"
            role="tabpanel"
            tabindex="0"
            aria-labelledby="promo-tab-start"
            data-promo-panel="start"
            hidden
        >
            <section class="section-block promotion-start-panel">
                <h2>Start a promotion</h2>
                <p class="subtle">
                    Pick what you are promoting and how often you want to be billed.
                </p>
                ${pausedBanner}
                <p
                    id="promotion-checkout-status"
                    class="form-status"
                    role="status"
                    aria-live="polite"
                    aria-atomic="true"
                    hidden
                ></p>
                ${promotionForm}
            </section>
            ${ownerSection}
        </div>
    `;

    const overviewPanel = `
        <div
            class="guild-setup-panel is-active"
            id="promo-panel-overview"
            role="tabpanel"
            tabindex="0"
            aria-labelledby="promo-tab-overview"
            data-promo-panel="overview"
        >
            ${overviewSection}
        </div>
    `;

    const tabs = `
        <div class="guild-tabs" role="tablist" aria-label="Promotions">
            <button
                class="guild-tab is-active"
                type="button"
                role="tab"
                id="promo-tab-overview"
                aria-selected="true"
                aria-controls="promo-panel-overview"
                data-promo-tab="overview"
            >Active promotions</button>
            <button
                class="guild-tab"
                type="button"
                role="tab"
                id="promo-tab-start"
                tabindex="-1"
                aria-selected="false"
                aria-controls="promo-panel-start"
                data-promo-tab="start"
            >Start a promotion</button>
        </div>
    `;

    const body = `
        ${hero}
        <div class="guild-setup-tabs">
            ${tabs}
            <div class="guild-panels">
                ${overviewPanel}
                ${startPanel}
            </div>
        </div>
        <script src="/ux/pages/promotions.js?v=${escapeHtml(PROMOTIONS_SCRIPT_VERSION)}" defer></script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        }),
    );
}
