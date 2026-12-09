/**
 * /profile — the signed-in member's own profile, inventory and account panels.
 *
 * EVERYTHING HERE IS THE READER'S OWN RECORD. Every query behind this model is
 * keyed on `session.user.id`, and the loader redirects an anonymous visitor
 * before any of them run, so this page never renders another account's wallet,
 * inventory, bookmarks, classes or linked accounts.
 *
 * Two disclosure rules are enforced in the loader rather than the template,
 * because a template that merely declined to print a field would still have
 * shipped it in this JSON:
 *
 *  1. **The UserProfile row is projected, never passed through.** The row
 *     carries far more than this page shows. Only the eight fields the page
 *     actually reads reach the model.
 *  2. **`superuser` is a boolean, and the panel it unlocks carries no data.**
 *     The VinTokens admin form is a form, not a report, so there is nothing to
 *     withhold beyond the flag itself.
 *
 * The one place names of OTHER accounts appear is the family tree, and those
 * are the reader's own recorded relations: their Discord display names, which
 * the reader can already see in Discord.
 */

/** A decoration the reader owns, with where it is currently applied. */
export type ProfileOwnedDecoration = {
    id: string;
    label: string;
    description: string;
    accent: string;
    background: string;
    scopes: Array<"portfolio" | "marketplace">;
    /** Resolved against the reader's active selections, not guessed. */
    portfolioActive: boolean;
    marketplaceActive: boolean;
};

/**
 * One of the four identity rows. `connected` and `href` are decisions, not
 * copy: whether the row links out at all depends on what is stored, and the
 * Google row is "connected" either through OAuth or through a Google link on
 * the portfolio.
 */
export type ProfileLinkedAccount = {
    provider: "discord" | "roblox" | "github" | "google";
    label: string;
    value: string;
    connected: boolean;
    href: string | null;
};

/** "" when the visitor did not just come back from an OAuth handoff. */
export type ProfileLinkState = "" | "linked" | "failed";

export type ProfileFamilyMember = {
    id: string;
    /** Discord display name, or the raw id when the lookup failed. */
    name: string;
    avatarUrl: string | null;
    /** "biological", "adoptive son", … Empty for a spouse, which has no kind. */
    meta: string;
};

export type ProfileBookmarkCard = {
    id: string;
    title: string;
    /** The card's eyebrow, already resolved through its two fallbacks. */
    eyebrow: string;
    authorTag: string;
    /** Markdown source; the surface renders it. */
    body: string;
    categoryLabel: string;
    /** Only "for-hire" listings show a verification chip. */
    showVerification: boolean;
    verification: string;
    roleLabel: string;
    /** "Hire" for a for-hire listing, "Apply" otherwise. */
    actionLabel: string;
};

export type ProfilePostStudioCard = {
    id: string;
    /** Null when the listing was never titled. */
    title: string | null;
    /** resolveMarketplaceStatus's verdict for the row. */
    overallStatus: string;
    /** Raw values decide whether a chip renders; the labels fill it. */
    category: string | null;
    categoryLabel: string;
    role: string | null;
    roleLabel: string;
    messageUrl: string | null;
};

export type ProfileMatchCard = {
    id: string;
    title: string;
    roleLabel: string;
    /** Truncated to 130 characters by the loader. */
    summary: string;
    /** Empty when the poster did not state one. */
    payment: string;
    views: number;
};

export type ProfileClassCard = {
    title: string;
    /** Empty when the host has not written one. */
    summary: string;
    /** Empty when untopiced. */
    topic: string;
    startsAtLabel: string;
    /** "SCHEDULED" | "LIVE" — the surface decides the pill. */
    status: string;
    durationMin: number | null;
    locationKind: string;
};

export type ProfileNextAction = {
    title: string;
    body: string;
    href: string;
    ctaLabel: string;
};

export type ProfileHypeTheme = {
    value: string;
    label: string;
    premium: boolean;
    /** Premium-only and the reader has no premium: the option is disabled. */
    locked: boolean;
};

export type ProfileViewData = {
    identity: {
        discordId: string;
        displayName: string;
        /** "@username". */
        alias: string;
        /** The uploaded picture, else the Discord avatar, else null. */
        avatarUrl: string | null;
        /** First letter of the display name, for the avatar fallback. */
        initial: string;
        /** Resolved headline, with "VinDevs member" as the fallback. */
        headline: string;
        /**
         * What the edit form prefills. Blank when the headline is the
         * fallback, so the member is not asked to re-save a value they never
         * chose.
         */
        headlineInput: string;
        /** Resolved description, with the "no description yet" fallback. */
        description: string;
        /** The stored text, unresolved, for the edit form. */
        aboutText: string;
        bannerUrl: string | null;
        /** Focus areas and primary tools from the portfolio, capped at 6. */
        tags: string[];
        /** "Department (Rank)", capped at 4. */
        staffChips: string[];
        /** The same list as plain text for the avatar caption. */
        staffSummary: string;
        /** "" when the member has no portfolio. */
        portfolioStatusLabel: string;
        portfolioUpdatedLabel: string;
    };
    premium: {
        active: boolean;
        /** ISO, for the shell's experience chrome. */
        expiresAt: string | null;
    };
    balances: {
        vinTokens: number;
        vinyls: number;
        vinTokensLabel: string;
        vinylsLabel: string;
    };
    hype: {
        /** HYPE_MODE_NAME. */
        name: string;
        /** HYPE_WIFI_WARNING. */
        wifiWarning: string;
        unlocked: boolean;
        /** Enabled AND unlocked; the two are separate flags on the snapshot. */
        enabled: boolean;
        /** The reader's price, which is the snapshot's or the catalog default. */
        cost: number;
        /** HYPE_UNLOCK_COST, the default the client script falls back to. */
        defaultCost: number;
        /**
         * The theme picker's options. Nothing currently mounts a select for
         * these on this page; they are kept because the premium lock is a read
         * decision and the appearance popup is the surface that will want them.
         */
        themes: ProfileHypeTheme[];
    };
    decorations: {
        /** Only what the reader owns, resolved against the catalog. */
        owned: ProfileOwnedDecoration[];
        activePortfolio: string | null;
        activeMarketplace: string | null;
        /** The full public catalog, seeded for the client script. */
        catalog: Record<string, unknown>[];
    };
    /** The reader's own snapshot, seeded for the client script. */
    experience: Record<string, unknown> | null;
    accounts: {
        rows: ProfileLinkedAccount[];
        /** Distinct from the Google row: the OAuth block asks only about OAuth. */
        githubOauthConnected: boolean;
        googleOauthConnected: boolean;
        githubLinkState: ProfileLinkState;
        googleLinkState: ProfileLinkState;
        /** The verified Google email, or "" when none is stored. */
        verifiedEmail: string;
        robloxId: string | null;
    };
    family: {
        hasFamily: boolean;
        /** FamilyConfig.moduleEnabled, defaulting to true. */
        enabled: boolean;
        parents: ProfileFamilyMember[];
        spouses: ProfileFamilyMember[];
        children: ProfileFamilyMember[];
    };
    marketplace: {
        bookmarks: ProfileBookmarkCard[];
        postStudio: ProfilePostStudioCard[];
        hasDraft: boolean;
        /** Count of live posts, for the stat strip. */
        postCount: number;
        /** Already capped at the three the page shows. */
        matches: ProfileMatchCard[];
    };
    classes: ProfileClassCard[];
    nextAction: ProfileNextAction | null;
    superuser: boolean;
};
