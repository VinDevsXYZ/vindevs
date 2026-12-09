import type { AssetListingView } from "./index";

const NEW_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

export const isNewListing = (listing: AssetListingView) => {
    const stamp = listing.approvedAt ?? listing.createdAt;
    if (!stamp) return false;
    return Date.now() - new Date(stamp).getTime() < NEW_WINDOW_MS;
};

export const discountPercent = (listing: AssetListingView) => {
    if (
        typeof listing.priceUsd !== "number" ||
        typeof listing.compareAtUsd !== "number" ||
        listing.compareAtUsd <= listing.priceUsd
    ) {
        return null;
    }
    const percent = Math.round(
        (1 - listing.priceUsd / listing.compareAtUsd) * 100,
    );
    return percent >= 5 ? percent : null;
};
