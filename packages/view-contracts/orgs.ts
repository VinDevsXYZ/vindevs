/**
 * The public organization storefront at /orgs/:slug.
 *
 * This is the most crawler-exposed org surface, so the loader has already
 * applied every disclosure decision by the time a model reaches here: a
 * roster name and avatar for an anonymous viewer has been through the
 * marketplace's redaction choke point, and listings carry no author identity.
 * A surface must render what it is given and must not re-derive identity.
 */

export type OrgRosterMember = {
    /** Carried for a stable React key only; never rendered. */
    userId: string;
    name: string;
    avatarUrl: string | null;
    /** Avatar fallback, built with the same rule as the org's own initials. */
    initials: string;
    role: string;
    title: string | null;
    isOwner: boolean;
};

export type OrgListingCard = {
    id: string;
    title: string;
    /** Canonical listing path, already built and encoded. */
    path: string;
    shortDescription: string | null;
    thumbnailUrl: string | null;
    paymentSummary: string | null;
    roleLabel: string | null;
};

export type OrgPortfolioCard = {
    slug: string;
    title: string;
    tagline: string | null;
    thumbnailUrl: string | null;
    availability: string | null;
};

/** Only counts that mean something; a row of zeroes reads as a dead storefront. */
export type OrgTrustStat = { value: string; label: string };

export type OrgProfile = {
    slug: string;
    name: string;
    kindLabel: string;
    tagline: string | null;
    about: string | null;
    logoUrl: string | null;
    headerUrl: string | null;
    availability: string | null;
    verified: boolean;
    /** False means a member is previewing a page the public cannot reach. */
    discoverable: boolean;
    initials: string;
};

export type OrgViewData = {
    org: OrgProfile;
    /** A member may preview a storefront that has not opted in to discovery. */
    isMember: boolean;
    /** One of the page's reads failed; the rest of the page is still true. */
    loadFailed: boolean;
    trust: OrgTrustStat[];
    skills: string[];
    focusAreas: string[];
    listings: { shown: OrgListingCard[]; total: number };
    portfolio: OrgPortfolioCard | null;
    roster: OrgRosterMember[];
    /**
     * `href` is only ever a `for-hire` listing. A `hiring` listing is the
     * opposite trade — the org is the buyer — so it can never sit behind a
     * button promising the visitor their budget is secured. `isHiringOnly`
     * says to explain that rather than offer nothing.
     */
    hire: { href: string | null; isHiringOnly: boolean };
    schema: {
        organization: Record<string, unknown>;
        breadcrumb: Record<string, unknown>;
    };
};
