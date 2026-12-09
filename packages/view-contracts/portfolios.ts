export type DirectoryPortfolio<DateValue = string> = {
    id: string;
    title: string;
    slug: string;
    tagline: string | null;
    bio: string | null;
    focusAreas: string[];
    primaryTools: string[];
    availability: string | null;
    rateCard: string | null;
    thumbnailUrl: string | null;
    likes: number;
    liked: boolean;
    publishedAt: DateValue | null;
    decorationAccent: string | null;
    moonAverage: number | null;
    moonCount: number;
};

export type CreatorDirectory<DateValue = string> = {
    portfolios: DirectoryPortfolio<DateValue>[];
    topFocusAreas: string[];
    ratingScale: number;
    csrfToken?: string;
};

export type PortfolioViewData = {
    id: string;
    slug: string;
    title: string;
    tagline: string | null;
    about: string | null;
    availability: string | null;
    rateCard: string | null;
    focusAreas: string[];
    primaryTools: string[];
    thumbnailUrl: string | null;
    highlightVideoUrl: string | null;
    media: { id: string; kind: string; url: string; caption: string | null }[];
    links: { label: string; url: string }[];
    listings: { id: string; href: string; title: string }[];
    isOwner: boolean;
    isPublic: boolean;
    hasCustomLayout: boolean;
    allowCvExport: boolean;
    likes: number;
    liked: boolean;
    csrfToken?: string;
};
