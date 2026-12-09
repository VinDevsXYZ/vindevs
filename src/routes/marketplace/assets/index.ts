import type { Request, Response } from "express";
import { renderPage, escapeHtml } from "@utils/render";
import { renderMarketplaceNetworkNav } from "@/utils/marketplaceNavigation";
import { getMarketplaceDiscordLoginUrl, renderMarketplaceSignInPrompt } from "@/services/AuthService/marketplaceAccess";
import type { AssetListingView } from "@/services/AssetMarketplaceService";
import { discountPercent, isNewListing } from "@/services/AssetMarketplaceService/listingFacts";
import { UI_ICONS } from "@/utils/streamlineIcons";
import { buildViewContext } from "@/views/_context";
import { load as loadAssetStorefront, type AssetStorefrontCreator } from "@/views/marketplace/assets";
import { renderMarketplaceRateLimit } from "../_publicRead";
import { AM_ICONS, ASSET_MARKET_VERSION, formatAssetPrice, renderAssetCard, renderAssetRail } from "./_cards";

const safeJson = (value: unknown) =>
    JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");

const MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
];

const staffPickMonthLabel = (month: string | null | undefined) => {
    if (!month) return null;
    const [, monthPart] = month.split("-");
    const index = Number(monthPart) - 1;
    return MONTH_NAMES[index] ?? null;
};

const renderFeatureSlab = (listing: AssetListingView) => {
    const href = `/marketplace/assets/${encodeURIComponent(listing.id)}`;
    const pickMonth = staffPickMonthLabel(listing.staffPick?.month);
    // Honest eyebrow only: "best seller" needs at least one real purchase,
    // "new" needs a fresh listing date; the last fallback claims nothing.
    const eyebrow = listing.staffPick
        ? `Staff pick${pickMonth ? ` - ${pickMonth}` : ""}`
        : listing.featured
          ? "Featured asset"
          : listing.purchaseCount > 0
            ? "Best seller"
            : isNewListing(listing)
              ? "New on the shelves"
              : "From the shelves";
    const discount = discountPercent(listing);
    const compare =
        discount && typeof listing.compareAtUsd === "number"
            ? `<s>$${listing.compareAtUsd.toFixed(listing.compareAtUsd % 1 ? 2 : 0)}</s>`
            : "";
    const rating = listing.rating.count
        ? `<span class="am-card__rating">${AM_ICONS.star}${Number(listing.rating.average ?? 0).toFixed(1)}<em>(${listing.rating.count})</em></span>`
        : "";
    const sold = listing.purchaseCount
        ? `<span>${listing.purchaseCount} sold</span>`
        : "";
    const fresh = isNewListing(listing) ? `<span>New this month</span>` : "";
    const verified = listing.seller.verifiedBadge
        ? `<span class="am-verified" data-vd-tip="Verified seller">${AM_ICONS.check}</span>`
        : "";
    const media = listing.thumbnailUrl
        ? `<img src="${escapeHtml(listing.thumbnailUrl)}" alt="${escapeHtml(listing.title)}" onerror="this.closest('.am-feature').classList.add('am-feature--noimg');" />`
        : `<span class="am-card__noimg" style="display:flex;">${AM_ICONS.spark}</span>`;
    const backdrop = listing.thumbnailUrl
        ? `<div class="am-feature__backdrop" style="background-image:url('${escapeHtml(listing.thumbnailUrl)}')"></div>`
        : `<div class="am-feature__backdrop" style="background:oklch(20% 0.03 258)"></div>`;

    return `<section class="am-feature" aria-label="Featured asset">
        ${backdrop}
        <a class="am-feature__media" href="${href}">${media}</a>
        <div class="am-feature__info">
            <span class="am-feature__eyebrow">${AM_ICONS.spark}${escapeHtml(eyebrow)}</span>
            <h2><a href="${href}">${escapeHtml(listing.title)}</a></h2>
            <p>${escapeHtml(listing.shortDescription)}</p>
            <div class="am-feature__proof">
                ${rating}
                ${sold}
                ${fresh}
                <span>by ${escapeHtml(listing.seller.tag)}</span>${verified}
            </div>
            <div class="am-feature__cta">
                <span class="am-feature__price">${escapeHtml(formatAssetPrice(listing.priceUsd))}${compare}</span>
                <a class="apply-button" href="${href}">View asset</a>
                <button type="button" class="am-iconbtn am-iconbtn--feature" data-save-toggle data-id="${escapeHtml(listing.id)}" aria-label="Save ${escapeHtml(listing.title)}" aria-pressed="false" data-vd-tip="Save">${AM_ICONS.heart}</button>
            </div>
        </div>
    </section>`;
};

/**
 * `creator.id` is a Discord snowflake and is also the `?sellerId=` filter
 * value, so a public viewer only ever reaches a seller through their public
 * portfolio. Sellers without one are rendered without a link.
 */
const renderCreatorsStrip = (
    creators: AssetStorefrontCreator[],
) => {
    if (creators.length < 3) return "";
    const cards = creators
        .map((creator) => {
            const { href } = creator;
            const tag = creator.tag || "VinDevs creator";
            const initial = (tag.trim()[0] || "V").toUpperCase();
            const proof = [
                `${creator.count} asset${creator.count === 1 ? "" : "s"}`,
                creator.sales ? `${creator.sales} sold` : null,
                creator.verified ? "Verified" : null,
            ]
                .filter(Boolean)
                .join(" - ");
            const inner = `
                <span class="am-creator__avatar" aria-hidden="true">${escapeHtml(initial)}</span>
                <span class="am-creator__meta">
                    <strong>${escapeHtml(tag)}${creator.verified ? `<span class="am-verified" data-vd-tip="Verified seller">${AM_ICONS.check}</span>` : ""}</strong>
                    <span>${escapeHtml(proof)}</span>
                </span>`;
            const classes = `am-creator${creator.verified ? " is-verified" : ""}${creator.premium ? " is-premium" : ""}`;
            return href
                ? `<a class="${classes}" href="${escapeHtml(href)}">${inner}</a>`
                : `<span class="${classes}">${inner}</span>`;
        })
        .join("");
    return `<section class="am-shelf" data-shelf="creators">
        <header class="am-shelf__head">
            <div>
                <h2>Creators to watch</h2>
                <p>The people behind the work, follow a name, browse their shelf.</p>
            </div>
        </header>
        <div class="am-creators">${cards}</div>
    </section>`;
};

export async function GET(req: Request, res: Response) {
    const result = await loadAssetStorefront(buildViewContext(req));
    if (result.kind !== "view") return renderMarketplaceRateLimit(res, result);
    const { shell, data } = result.envelope;
    if (data.presentation !== "storefront") return res.sendStatus(404);
    const {
        initial, paymentStatus, rails, creators, feature, listings, totalListings,
        popularCategories, trendingTags, shelfMeta, viewer, assetsSignInRedirect,
        signInUrl, categories, assetTypes, priceRanges, sortOptions,
    } = data;
    const railsHtml = rails.map(renderAssetRail);
    const sellHref = viewer.canInteract
        ? "/marketplace/assets/create"
        : getMarketplaceDiscordLoginUrl("/marketplace/assets/create");
    const sellLabel = viewer.canInteract
        ? "Sell an asset"
        : "Sign in to sell";
    const publicSignInPanel = viewer.isPublic
        ? renderMarketplaceSignInPrompt({
              redirectTo: assetsSignInRedirect,
              heading: "Browsing is open. Signing in unlocks checkout.",
              body: "Every approved asset is listed here without an account. Buying, reviewing, asking a question or publishing your own asset needs a signed-in Discord account.",
              note: "Checkout is protected: payouts are held for 7 days and disputes pause release while staff review.",
              actionLabel: "Sign in with Discord",
              secondaryHref: "/marketplace/hiring",
              secondaryLabel: "How protection works",
          })
        : "";

    const categoryChips = categories.map(
        (option) =>
            `<button type="button" class="am-chip" data-am-category="${option.value}" aria-pressed="${initial.category === option.value ? "true" : "false"}">${option.label}</button>`
    ).join("");
    const priceChips = priceRanges.map(
        (option) =>
            `<button type="button" class="am-chip" data-am-price="${option.value}" aria-pressed="${initial.price === option.value ? "true" : "false"}">${option.label}</button>`
    ).join("");
    const typeChips = assetTypes.map(
        (option) =>
            `<button type="button" class="am-chip" data-am-type="${option.value}" aria-pressed="${initial.assetType === option.value ? "true" : "false"}">${option.label}</button>`
    ).join("");
    const sortSegment = sortOptions.map(
        (option) =>
            `<button type="button" data-am-sort="${option.value}" aria-pressed="${initial.sort === option.value ? "true" : "false"}"><span class="vd-seg__label">${option.label}</span></button>`
    ).join("");

    const emptyMarket = totalListings === 0;

    const browseHtml = emptyMarket
        ? `<div class="am-empty">
                ${AM_ICONS.spark}
                <h3>The shelves are being stocked</h3>
                <p>VinDevs Assets is open for its first sellers. Publish a listing and be the storefront everyone else discovers.</p>
                <div class="am-empty__actions">
                    <a class="apply-button" href="${escapeHtml(sellHref)}">${escapeHtml(sellLabel)}</a>
                    <a class="ghost-button" href="/marketplace">Browse hiring instead</a>
                </div>
            </div>`
        : `${feature ? renderFeatureSlab(feature) : ""}
            ${railsHtml.join("\n")}
            ${renderCreatorsStrip(creators)}
            <section class="am-shelf" data-shelf="all">
                <header class="am-shelf__head">
                    <div>
                        <h2>Browse everything</h2>
                        <p>${totalListings} asset${totalListings === 1 ? "" : "s"} on the shelves, protected checkout on all of them.</p>
                    </div>
                    <div class="am-shelf__tools">
                        <a class="am-shelf__all" href="/marketplace/assets?all=1&sort=popular" data-see-all="all=1&sort=popular">See all${AM_ICONS.arrowRight}</a>
                    </div>
                </header>
                <div class="am-grid">
                    ${listings.map((listing) => renderAssetCard(listing)).join("")}
                </div>
            </section>`;

    const body = `
        <link rel="stylesheet" href="/ux/asset-market.css?v=${ASSET_MARKET_VERSION}" />
        ${renderMarketplaceNetworkNav("assets")}
        <div class="am-page" id="am-page">
            <header class="am-masthead">
                <div class="am-masthead__row">
                    <div class="am-masthead__title">
                        <h1>Assets</h1>
                        <p>Models, scripts, UI kits and builds from VinDevs creators. Checkout is protected, delivery is instant.</p>
                    </div>
                    <div class="am-masthead__actions u-row-10">
                        <button type="button" class="ghost-button am-cartbtn" data-cart-open aria-label="Cart" data-vd-tip="Cart">
                            ${AM_ICONS.cart}
                            <span class="am-cartbtn__count" data-cart-count>0</span>
                        </button>
                        <a class="apply-button" href="${escapeHtml(sellHref)}">${escapeHtml(sellLabel)}</a>
                    </div>
                </div>
                <div class="am-commandbar">
                    <div class="am-searchbox" id="am-searchbox">
                        ${AM_ICONS.search}
                        <input id="am-search-input" type="search" autocomplete="off" spellcheck="false"
                            placeholder="Search assets, creators, tags…"
                            value="${escapeHtml(initial.search)}" aria-label="Search assets" />
                        <button type="button" class="am-searchbox__clear" id="am-search-clear" aria-label="Clear search" data-vd-tip="Clear search">×</button>
                        <span class="am-searchbox__key" aria-hidden="true">/</span>
                    </div>
                    <!-- Plain popup of buttons/links; no listbox role because the
                         children are not options and the input is not a combobox. -->
                    <div class="am-suggest" id="am-suggest"></div>
                </div>
                <div class="am-filterbar" role="group" aria-label="Filters">
                    ${categoryChips}
                    <span class="am-filterbar__divider" aria-hidden="true"></span>
                    ${priceChips}
                    <span class="am-filterbar__divider" aria-hidden="true"></span>
                    <button type="button" class="am-chip" id="am-chip-saved" aria-pressed="false">${AM_ICONS.heart}Saved <span data-saved-count>0</span></button>
                </div>
                <div class="am-activebar" id="am-activebar"></div>
            </header>

            <section class="am-results" aria-live="polite">
                <div class="am-results__meta">
                    <span class="am-results__count" id="am-results-count"><strong data-count="0">0</strong> <span id="am-results-word">assets</span></span>
                    <div class="am-results__tools">
                        <div class="am-typechips">${typeChips}</div>
                        <div class="vd-seg" role="group" aria-label="Sort">${sortSegment}</div>
                    </div>
                </div>
                <div class="am-grid" id="am-results-grid" aria-busy="false"></div>
                <div class="am-empty" id="am-results-empty" style="display:none;">
                    ${AM_ICONS.search}
                    <h3>No assets match</h3>
                    <p>Loosen a filter or try a shorter search.</p>
                    <div class="am-empty__actions">
                        <button type="button" class="ghost-button" data-clear-all>Clear filters</button>
                        <a class="apply-button" href="${escapeHtml(sellHref)}">${escapeHtml(sellLabel)}</a>
                    </div>
                </div>
                <div class="am-loadmore">
                    <button type="button" class="ghost-button" id="am-load-more" style="display:none;">Show more</button>
                </div>
            </section>

            <div class="am-browse">
                ${browseHtml}
            </div>

            ${publicSignInPanel}
        </div>

        <div class="am-cart-backdrop" id="am-cart-backdrop"></div>
        <aside class="asset-cart am-cart" id="asset-cart" aria-hidden="true" aria-label="Cart">
            <div class="asset-cart-header">
                <div>
                    <span class="subtle">Checkout</span>
                    <h3>Your cart</h3>
                </div>
                <div class="vd-toolbar">
                    <button class="vd-iconbtn vd-iconbtn--danger" id="asset-cart-clear" type="button" aria-label="Clear cart" data-vd-tip="Clear cart">${UI_ICONS.trash}</button>
                    <button class="vd-iconbtn" id="asset-cart-close" type="button" aria-label="Close cart" data-vd-tip="Close">${UI_ICONS.close}</button>
                </div>
            </div>
            <div class="asset-cart-summary">
                <div>
                    <span class="subtle">Items</span>
                    <strong data-cart-count>0</strong>
                </div>
                <div>
                    <span class="subtle">Total</span>
                    <strong data-cart-total>$0.00</strong>
                </div>
            </div>
            <div class="asset-cart-body" id="asset-cart-items"></div>
            <div class="asset-cart-footer">
                <button class="apply-button" id="asset-cart-checkout" type="button">Secure checkout</button>
                <p class="subtle">Stripe checkout. Payouts are held 7 days for buyer protection.</p>
                <p class="form-status" id="asset-cart-status" style="display:none;"></p>
            </div>
        </aside>

        <div class="am-toast" id="am-toast" role="status"></div>

        <script>
            window.__AM_BOOT__ = ${safeJson({
                initial,
                popular: popularCategories,
                trendingTags,
                paymentStatus,
                shelfMeta,
                // asset-market.js reads this to keep Discord identity out of
                // the client-rendered results: no seller snowflake in the DOM,
                // no `?sellerId=` in the URL, no Creators suggestion group.
                // /api/marketplace/assets redacts for public viewers too, so
                // this is the second line of defence, not the only one.
                publicViewer: viewer.isPublic,
                signInUrl,
            })};
        </script>
        <script src="/ux/asset-market.js?v=${ASSET_MARKET_VERSION}" defer></script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        })
    );
}
