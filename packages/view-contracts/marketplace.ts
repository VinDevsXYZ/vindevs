export const marketplaceAudiences = {
    community: "c2c",
    talent: "b2c",
    studios: "b2b",
} as const;

export type MarketplaceSegment = keyof typeof marketplaceAudiences;

export type MarketplaceCardData = {
    id: string;
    href: string;
    title: string;
    summary: string;
    role: string | null;
    creator: string;
    category: string | null;
    budget: string;
    verified: boolean;
    flagged: boolean;
    thumbnailUrl: string | null;
    bookmarked: boolean;
};

export type MarketplacePageData = {
    listings: MarketplaceCardData[];
    total: number;
    page: number;
    hasNext: boolean;
    hasPrevious: boolean;
    filters: {
        roles: { value: string; label: string }[];
        origins: string[];
        destinations: { id: string; name: string }[];
    };
    canInteract: boolean;
    canSave: boolean;
    canPost: boolean;
    csrfToken?: string;
};

export type MarketplaceListingData = {
    listing: {
        id: string;
        title: string;
        description: string;
        category: string | null;
        categoryLabel: string | null;
        flagged: boolean;
        thumbnailUrl: string | null;
    };
    canonicalPath: string;
    description: string;
    metaFacts: { label: string; value: string; detail?: string }[];
    trustSignals: string[];
    creatorName: string;
    portfolioUrl: string | null;
    canInteract: boolean;
    holdDays: number;
};
