/**
 * Cache-bust versions for the two marketplace stylesheets.
 *
 * These live in one place because /marketplace and /portfolios both load
 * both sheets: the versions used to be hardcoded at each <link>, which is
 * how they drifted apart. Bump the relevant constant whenever you edit
 * public/ux/asset-market.css or public/ux/discovery-hub.css, the static
 * handler serves them with a one-hour max-age, so an unbumped edit is
 * invisible to anyone with a warm cache.
 */
export const ASSET_MARKET_VERSION = "20261109-utils-e";
export const SHORTLIST_ASSET_VERSION = "20261109-utils-e";
export const DISCOVERY_HUB_VERSION = "20261109-utils-e";
