import {
    STANDARD_ASSET_PLATFORM_FEE_PERCENT,
    PREMIUM_ASSET_PLATFORM_FEE_PERCENT,
} from "@/services/AssetMarketplaceService/fees";
import { MARKETPLACE_BOOKMARK_LIMIT } from "@/services/MarketplaceService/userData";

/**
 * Portfolio publishing capacity. Declared here, next to the rest of the
 * free/premium deltas, and imported by the builder that enforces it, so the
 * number the Premium page advertises is the number the builder allows.
 */
export const FREE_PORTFOLIO_LIMITS = {
    media: 12,
    links: 10,
    customNodes: 40,
} as const;

export const PREMIUM_PORTFOLIO_LIMITS = {
    media: 24,
    links: 20,
    customNodes: 80,
} as const;

export type PremiumFeatureStatus = "live" | "preview" | "conditional";

export type PremiumFeature = {
    id: string;
    group: "marketplace" | "creator" | "selling" | "community";
    title: string;
    summary: string;
    free: string;
    premium: string;
    status: PremiumFeatureStatus;
    href: string;
};

export const PREMIUM_FEATURES: PremiumFeature[] = [
    {
        id: "priority-listings",
        group: "marketplace",
        title: "Priority marketplace placement",
        summary:
            "Your listings stay pinned above standard ones and carry a Premium seller badge.",
        free: "Standard placement",
        premium: "Priority placement + badge",
        status: "live",
        href: "/marketplace",
    },
    {
        id: "marketplace-views",
        group: "marketplace",
        title: "Marketplace views",
        summary:
            "Switch the results between the column board, a gallery, and a compact list.",
        free: "Columns only",
        premium: "Columns, gallery, and list",
        status: "live",
        href: "/marketplace",
    },
    {
        id: "bookmarks",
        group: "marketplace",
        title: "Marketplace bookmarks",
        summary: `Save a listing while you are browsing and come back to it later. You can keep up to ${MARKETPLACE_BOOKMARK_LIMIT} at a time.`,
        free: "Not included",
        premium: `Up to ${MARKETPLACE_BOOKMARK_LIMIT} saved listings`,
        status: "live",
        href: "/bookmark",
    },
    {
        id: "listing-style",
        group: "marketplace",
        title: "Premium listing presentation",
        summary:
            "Set a Premium accent colour on the listing, and use the decoration overlays that only Premium sellers can apply.",
        free: "Standard presentation",
        premium: "Custom accent + premium overlays",
        status: "live",
        href: "/marketplace/create",
    },
    {
        id: "lead-analytics",
        group: "creator",
        title: "Private lead analytics",
        summary:
            "See who viewed and saved your listings, how quickly you replied, and which contacts turned into work.",
        free: "Public counters",
        premium: "Private leads + conversion analytics",
        status: "live",
        href: "/profile/growth-studio",
    },
    {
        id: "growth-studio",
        group: "creator",
        title: "Growth Studio",
        summary:
            "One page showing marketplace performance, portfolio health, asset sales, and matches, with the next actions ranked. Still being built.",
        free: "Feature preview",
        premium: "Full workspace",
        status: "preview",
        href: "/profile/growth-studio",
    },
    {
        id: "focus-mode",
        group: "creator",
        title: "Focus Mode",
        summary:
            "Swap the site navigation for a small dock holding only the pages you work in.",
        free: "Not included",
        premium: "Full focused workspace",
        status: "live",
        href: "/profile",
    },
    {
        id: "portfolio-capacity",
        group: "creator",
        title: "Expanded portfolio publishing",
        summary: `Twice the room in every portfolio you publish: ${PREMIUM_PORTFOLIO_LIMITS.media} media items instead of ${FREE_PORTFOLIO_LIMITS.media}, and video you upload rather than link to.`,
        free: `${FREE_PORTFOLIO_LIMITS.media} media / ${FREE_PORTFOLIO_LIMITS.links} links / ${FREE_PORTFOLIO_LIMITS.customNodes} blocks`,
        premium: `${PREMIUM_PORTFOLIO_LIMITS.media} media / ${PREMIUM_PORTFOLIO_LIMITS.links} links / ${PREMIUM_PORTFOLIO_LIMITS.customNodes} blocks + hosted video`,
        status: "live",
        href: "/portfolios/create",
    },
    {
        id: "seller-fee",
        group: "selling",
        title: "Lower asset seller fee",
        summary: `On a $100 sale the fee drops from $${STANDARD_ASSET_PLATFORM_FEE_PERCENT} to $${PREMIUM_ASSET_PLATFORM_FEE_PERCENT}. The rate that applies is the one active when the sale completes.`,
        free: `${STANDARD_ASSET_PLATFORM_FEE_PERCENT}% seller fee`,
        premium: `${PREMIUM_ASSET_PLATFORM_FEE_PERCENT}% seller fee`,
        status: "live",
        href: "/marketplace/assets/create",
    },
    {
        id: "voice-rooms",
        group: "community",
        title: "Premium voice rooms",
        summary:
            "Open a private, listed, or public room, name co-controllers, set who may join, and moderate or archive it while it runs.",
        free: "Not included",
        premium: "Full room controls",
        status: "live",
        href: "/profile/premium-management",
    },
    {
        id: "community-benefits",
        group: "community",
        title: "Community recognition",
        summary:
            "The Premium role in the VinDevs Discord server. Giveaways can also grant extra entries, but only where the organiser turns that on.",
        free: "Standard role and entries",
        premium: "Premium role + configured entry bonus",
        status: "conditional",
        href: "/join/vindevs",
    },
];

/**
 * Groups are named after the part of the product they change, so the heading
 * is a place rather than a slogan. They carry no summary line: four sections
 * each with an eyebrow, a two-word title and a same-length imperative sentence
 * is a copy template, and every summary written for one ended up restating the
 * features listed directly beneath it.
 */
export const PREMIUM_GROUPS = [
    { id: "marketplace", title: "Marketplace" },
    { id: "creator", title: "Creator tools" },
    { id: "selling", title: "Selling assets" },
    { id: "community", title: "Community" },
] as const;

/**
 * The headline deltas, in the order they matter to a seller deciding whether
 * to pay. Every value is read from the constant the platform enforces, so this
 * list cannot quote a number the product does not honour.
 */
export const PREMIUM_HEADLINE_CHANGES = [
    {
        label: "Asset seller fee",
        free: `${STANDARD_ASSET_PLATFORM_FEE_PERCENT}%`,
        premium: `${PREMIUM_ASSET_PLATFORM_FEE_PERCENT}%`,
    },
    {
        label: "Portfolio media",
        free: String(FREE_PORTFOLIO_LIMITS.media),
        premium: String(PREMIUM_PORTFOLIO_LIMITS.media),
    },
    {
        label: "Portfolio links",
        free: String(FREE_PORTFOLIO_LIMITS.links),
        premium: String(PREMIUM_PORTFOLIO_LIMITS.links),
    },
    {
        label: "Custom blocks",
        free: String(FREE_PORTFOLIO_LIMITS.customNodes),
        premium: String(PREMIUM_PORTFOLIO_LIMITS.customNodes),
    },
    {
        label: "Saved listings",
        free: "0",
        premium: String(MARKETPLACE_BOOKMARK_LIMIT),
    },
] as const;

/**
 * Billing answers. Each one is a statement about behaviour that exists in
 * code today: grantPremium() stacks a new term onto an unexpired one,
 * createStripeCheckoutSession() opens a one-off payment (not a subscription)
 * for the default packs, and premium is stored per account on UserProfile.
 */
export const PREMIUM_FAQ = [
    {
        q: "Does Premium renew automatically?",
        a: "No. A plan is one payment for a fixed number of days. When those days run out Premium switches off by itself, so there is nothing to cancel.",
    },
    {
        q: "What happens if I buy again before my current days run out?",
        a: "The new days are added to the end of what you have left rather than replacing it. Buying early costs you nothing.",
    },
    {
        q: "How is payment handled?",
        a: "Checkout runs on Stripe. You enter card details on Stripe's own page, and VinDevs never receives them.",
    },
    {
        q: "Where does Premium apply?",
        a: "To your VinDevs account, everywhere at once. There is no separate Premium dashboard. The benefits show up inside the marketplace, the portfolio builder, the asset seller flow, and the community tools you already use.",
    },
] as const;

export const getPremiumFeaturesByGroup = (
    group: (typeof PREMIUM_GROUPS)[number]["id"],
) => PREMIUM_FEATURES.filter((feature) => feature.group === group);
