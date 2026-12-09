import { discountPercent, isNewListing } from "@/services/AssetMarketplaceService/listingFacts";
import { escapeHtml } from "@utils/render";
import type { AssetListingView } from "@/services/AssetMarketplaceService";

/**
 * Shared server-side renderers for the Assets marketplace discovery surfaces.
 * The client renderer in public/ux/asset-market.js mirrors this exact DOM
 * (same .am-* classes) for search/filter results, keep both in sync.
 */

/**
 * Re-exported so the assets routes can keep importing it from here. The
 * constant itself lives in ../_assetVersions, which /marketplace and
 * /portfolios share.
 */
export { ASSET_MARKET_VERSION } from "../_assetVersions";

export const AM_ICONS = {
    heart: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 20s-7-4.35-9.33-8.53C1.2 8.8 2.6 5.5 5.87 5.06 7.83 4.8 9.5 5.7 12 8.09c2.5-2.39 4.17-3.29 6.13-3.03 3.27.44 4.67 3.74 3.2 6.41C19 15.65 12 20 12 20Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`,
    cartPlus: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 5h2l2 11h9l2-7H7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="10" cy="20" r="1.2" fill="currentColor"/><circle cx="17" cy="20" r="1.2" fill="currentColor"/><path d="M15 3.5v5M12.5 6h5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
    check: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12.5l4.2 4L19 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    star: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3.4l2.47 5.3 5.8.62-4.33 3.92 1.2 5.72L12 16.06 6.86 18.96l1.2-5.72L3.73 9.32l5.8-.62L12 3.4Z"/></svg>`,
    arrowLeft: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    arrowRight: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9.5 5.5 6.5 6.5-6.5 6.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    shield: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3l7 3v5c0 4.6-3 8.2-7 10-4-1.8-7-5.4-7-10V6l7-3Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M9 12l2 2 4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    bolt: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M13 3 5 13h6l-1 8 8-10h-6l1-8Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`,
    cart: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 5h2l2 11h9l2-7H7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="10" cy="20" r="1.2" fill="currentColor"/><circle cx="17" cy="20" r="1.2" fill="currentColor"/></svg>`,
    search: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="11" cy="11" r="6.4" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4.4 4.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
    spark: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3.5c.7 3.9 2.6 5.8 6.5 6.5-3.9.7-5.8 2.6-6.5 6.5-.7-3.9-2.6-5.8-6.5-6.5 3.9-.7 5.8-2.6 6.5-6.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M18.8 14.6c.35 1.95 1.3 2.9 3.2 3.2-1.9.35-2.85 1.3-3.2 3.2-.35-1.9-1.3-2.85-3.2-3.2 1.9-.3 2.85-1.25 3.2-3.2Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>`,
    clock: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.2" stroke="currentColor" stroke-width="1.7"/><path d="M12 7.5V12l3 2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
} as const;

export const formatAssetPrice = (priceUsd: number | null | undefined) => {
    if (typeof priceUsd !== "number") return "On request";
    if (Number.isInteger(priceUsd)) return `$${priceUsd}`;
    return `$${priceUsd.toFixed(2)}`;
};

/**
 * One card, three contexts (grid, rail, related). Media-first: the artwork is
 * the pitch, the price sits on the artwork edge where the eye scans, social
 * proof (rating, sold) rides the meta lines. No summary paragraph, the
 * title + thumbnail carry curiosity; the click completes it.
 */
export const renderAssetCard = (listing: AssetListingView) => {
    const href = `/marketplace/assets/${encodeURIComponent(listing.id)}`;
    const title = escapeHtml(listing.title);
    const priceLabel = escapeHtml(formatAssetPrice(listing.priceUsd));
    const discount = discountPercent(listing);
    const fresh = isNewListing(listing);

    const badges: string[] = [];
    if (listing.staffPick) {
        badges.push(`<span class="am-badge am-badge--pick">Staff pick</span>`);
    } else if (listing.featured) {
        badges.push(`<span class="am-badge am-badge--pick">Featured</span>`);
    }
    if (fresh) badges.push(`<span class="am-badge am-badge--new">New</span>`);
    if (discount)
        badges.push(
            `<span class="am-badge am-badge--deal">&minus;${discount}%</span>`
        );

    const media = listing.thumbnailUrl
        ? `<img src="${escapeHtml(listing.thumbnailUrl)}" alt="" loading="lazy" onerror="this.closest('.am-card__media').classList.add('is-missing');this.remove();" />`
        : "";
    const watermark = listing.watermarkUrl
        ? `<span class="am-card__wm am-card__wm--img"><img src="${escapeHtml(listing.watermarkUrl)}" alt="" loading="lazy" /></span>`
        : listing.watermarkText
          ? `<span class="am-card__wm">${escapeHtml(listing.watermarkText)}</span>`
          : "";

    // No rating yet renders nothing: a page of "Unrated" labels is page-wide
    // zero-value noise. The category label keeps the scan row balanced.
    const rating =
        listing.rating.count > 0
            ? `<span class="am-card__rating" data-vd-tip="${Number(listing.rating.average ?? 0).toFixed(1)} out of 5 from ${listing.rating.count} review${listing.rating.count === 1 ? "" : "s"}">${AM_ICONS.star}${Number(listing.rating.average ?? 0).toFixed(1)}<em>(${listing.rating.count})</em></span>`
            : "";

    const sold =
        listing.purchaseCount > 0
            ? `<span class="am-card__sold">${listing.purchaseCount} sold</span>`
            : "";

    const verified = listing.seller.verifiedBadge
        ? `<span class="am-verified" data-vd-tip="Verified seller">${AM_ICONS.check}</span>`
        : "";

    const compare =
        discount && typeof listing.compareAtUsd === "number"
            ? `<s>$${listing.compareAtUsd.toFixed(listing.compareAtUsd % 1 ? 2 : 0)}</s>`
            : "";

    const decorated = listing.decoration
        ? ` am-card--styled" style="--decoration-accent:${escapeHtml(listing.decoration.accent)}`
        : "";

    const purchasable = typeof listing.priceUsd === "number";

    return `<article class="am-card${decorated}" data-listing-id="${escapeHtml(listing.id)}">
        <a class="am-card__media" href="${href}" tabindex="-1" aria-hidden="true">
            ${media}
            <span class="am-card__noimg">${AM_ICONS.spark}</span>
            ${watermark}
            ${badges.length ? `<span class="am-card__badges">${badges.join("")}</span>` : ""}
            <span class="am-card__price">${priceLabel}${compare}</span>
        </a>
        <div class="am-card__actions">
            <button type="button" class="am-iconbtn" data-save-toggle data-id="${escapeHtml(listing.id)}" aria-label="Save ${title}" aria-pressed="false" data-vd-tip="Save">${AM_ICONS.heart}</button>
            ${purchasable ? `<button type="button" class="am-iconbtn" data-cart-quick data-id="${escapeHtml(listing.id)}" aria-label="Add ${title} to cart" data-vd-tip="Add to cart">${AM_ICONS.cartPlus}</button>` : ""}
        </div>
        <div class="am-card__body">
            <div class="am-card__scan">
                <span class="am-card__cat">${escapeHtml(listing.category ?? "Asset")}</span>
                ${rating}
            </div>
            <a class="am-card__title" href="${href}">${title}</a>
            <div class="am-card__seller">
                <span class="am-card__by">by ${escapeHtml(listing.seller.tag)}</span>${verified}
                ${sold}
            </div>
        </div>
    </article>`;
};

/**
 * Horizontal shelf. Scroll-snap rail with arrow paddles; the header carries a
 * "see all" jump that pre-applies the matching filter in results mode.
 */
export const renderAssetRail = (options: {
    key: string;
    title: string;
    subtitle?: string;
    listings: AssetListingView[];
    seeAllParams?: string;
}) => {
    if (!options.listings.length) return "";
    const seeAll = options.seeAllParams
        ? `<a class="am-shelf__all" href="/marketplace/assets?${options.seeAllParams}" data-see-all="${escapeHtml(options.seeAllParams)}">See all${AM_ICONS.arrowRight}</a>`
        : "";
    return `<section class="am-shelf" data-shelf="${escapeHtml(options.key)}">
        <header class="am-shelf__head">
            <div>
                <h2>${escapeHtml(options.title)}</h2>
                ${options.subtitle ? `<p>${escapeHtml(options.subtitle)}</p>` : ""}
            </div>
            <div class="am-shelf__tools">
                ${seeAll}
                <button type="button" class="am-paddle" data-rail-prev aria-label="Scroll ${escapeHtml(options.title)} back" disabled>${AM_ICONS.arrowLeft}</button>
                <button type="button" class="am-paddle" data-rail-next aria-label="Scroll ${escapeHtml(options.title)} forward">${AM_ICONS.arrowRight}</button>
            </div>
        </header>
        <div class="am-rail" data-rail tabindex="0" role="list" aria-label="${escapeHtml(options.title)}">
            ${options.listings.map((listing) => renderAssetCard(listing)).join("")}
        </div>
    </section>`;
};
