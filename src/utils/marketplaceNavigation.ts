import { escapeHtml } from "@/utils/render";

type MarketplaceNetworkSection =
    | "marketplace"
    | "assets"
    | "portfolios"
    | "hiring";

const NETWORK_LINKS: Array<{
    section: MarketplaceNetworkSection;
    label: string;
    description: string;
    href: string;
}> = [
    {
        section: "marketplace",
        label: "Listings",
        description: "Find work and creators",
        href: "/marketplace",
    },
    {
        section: "assets",
        label: "Assets",
        description: "Buy production-ready files",
        href: "/marketplace/assets",
    },
    {
        section: "portfolios",
        label: "Creators",
        description: "Review work and proof",
        href: "/portfolios",
    },
    {
        section: "hiring",
        label: "Protected hiring",
        description: "Contract and deliver safely",
        href: "/marketplace/hiring",
    },
];

export const renderMarketplaceNetworkNav = (
    activeSection: MarketplaceNetworkSection
) => `
    <nav class="marketplace-network-nav" aria-label="Marketplace network">
        ${NETWORK_LINKS.map(
            (link) => `
                <a class="marketplace-network-link${
                    link.section === activeSection ? " is-active" : ""
                }" href="${escapeHtml(link.href)}"${
                    link.section === activeSection ? ' aria-current="page"' : ""
                }>
                    <strong>${escapeHtml(link.label)}</strong>
                    <span>${escapeHtml(link.description)}</span>
                </a>
            `
        ).join("")}
    </nav>
`;

export type MarketplaceSegmentKey = "community" | "talent" | "studios";

export const MARKETPLACE_SEGMENTS: Array<{
    key: MarketplaceSegmentKey;
    audience: "c2c" | "b2c" | "b2b";
    label: string;
    tag: string;
    blurb: string;
    href: string;
}> = [
    {
        key: "community",
        audience: "c2c",
        label: "Community",
        tag: "C2C",
        blurb: "Freelancers and creators hiring peer-to-peer, open to all.",
        href: "/marketplace/community",
    },
    {
        key: "talent",
        audience: "b2c",
        label: "Talent",
        tag: "B2C",
        blurb: "Businesses hiring individual freelancers.",
        href: "/marketplace/talent",
    },
    {
        key: "studios",
        audience: "b2b",
        label: "Studios",
        tag: "B2B",
        blurb: "Businesses partnering with studios & agencies.",
        href: "/marketplace/studios",
    },
];

/**
 * The three audience segments as a beautified rail of anchor cards. Anchors work
 * with zero JS (a client enhancement can intercept for in-place filtering). Pass
 * the active audience ("c2c"|"b2c"|"b2b" or "" for the all/default feed).
 */
export const renderMarketplaceSegmentRail = (activeAudience?: string) => `
    <nav class="marketplace-segment-rail" aria-label="Marketplace segments">
        <a class="marketplace-segment-card marketplace-segment-card--all${
            !activeAudience ? " is-active" : ""
        }" href="/marketplace"${!activeAudience ? ' aria-current="page"' : ""}>
            <span class="marketplace-segment-card__tag">ALL</span>
            <strong>All listings</strong>
            <span class="marketplace-segment-card__blurb">Everything across every segment.</span>
        </a>
        ${MARKETPLACE_SEGMENTS.map((segment) => {
            const active = segment.audience === activeAudience;
            return `<a class="marketplace-segment-card marketplace-segment-card--${
                segment.audience
            }${active ? " is-active" : ""}" href="${escapeHtml(segment.href)}"${
                active ? ' aria-current="page"' : ""
            } data-marketplace-segment="${segment.audience}">
                <span class="marketplace-segment-card__tag">${escapeHtml(segment.tag)}</span>
                <strong>${escapeHtml(segment.label)}</strong>
                <span class="marketplace-segment-card__blurb">${escapeHtml(segment.blurb)}</span>
            </a>`;
        }).join("")}
    </nav>
`;
