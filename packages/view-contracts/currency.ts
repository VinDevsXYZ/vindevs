/**
 * /currency — the VinToken shop, the decoration catalog and the wallet.
 *
 * Everything here is either a public catalog or the READER'S OWN wallet. The
 * experience snapshot is the signed-in visitor's own record and no other
 * account's balance, inventory or premium state is read, so there is nothing
 * on this page to withhold from one viewer and show to another.
 *
 * The one thing that is conditional is the shell's experience chrome:
 * `experienceChrome` is null for a visitor with no snapshot, and that null is
 * what makes the route omit renderPage's `experienceFlags` and
 * `experienceBalances` entirely rather than sending zeroes.
 */

/**
 * A decoration pack as the shop renders it. The shape is owned by
 * ExperienceService's DECORATION_CATALOG (DecorationPack), which also carries
 * a full design-pack profile; the named fields are the ones this page reads and
 * the index signature carries the rest through verbatim rather than restating
 * a 60-line service type that would drift.
 */
export type CurrencyDecorationPack = {
    id: string;
    label: string;
    description: string;
    price: number;
    accent: string;
    background: string;
    scopes: Array<"portfolio" | "marketplace">;
    requiresPremium?: boolean;
    collectionId?: string;
    rarity?: "common" | "rare" | "epic" | "legendary";
} & Record<string, unknown>;

/** Owned by Payments/catalog's VinTokenPack. */
export type CurrencyVinTokenPack = {
    id: string;
    label: string;
    tokens: number;
    amountUsd: number;
    description?: string;
    badge?: string;
} & Record<string, unknown>;

/** Owned by Payments/catalog's PremiumPack. */
export type CurrencyPremiumPack = {
    id: string;
    label: string;
    days: number;
    amountUsd: number;
    description?: string;
    badge?: string;
} & Record<string, unknown>;

/** Owned by Payments/catalog's RobuxVinTokenPack. */
export type CurrencyRobuxPack = {
    id: string;
    label: string;
    tokens: number;
    amountUsd: number;
    description?: string;
    badge?: string;
    gamePassId?: string;
    tax: {
        baseRobux: number;
        marketplaceTaxRate: number;
        marketplaceTaxRobux: number;
        devexTaxRate: number;
        devexTaxRobux: number;
        totalRobux: number;
    };
} & Record<string, unknown>;

/** "" when the visitor did not come back from a checkout. */
export type CurrencyPaymentState = "" | "success" | "cancel";

export type CurrencyViewData = {
    /**
     * The reader's own snapshot, seeded verbatim so the client can render the
     * owned/applied state without a second round trip. Null when signed out.
     */
    experience: Record<string, unknown> | null;
    /**
     * Raw inputs for the shell's experience chrome. Null when there is no
     * snapshot, which is how the route knows to omit both renderPage
     * arguments instead of passing zeroes.
     */
    experienceChrome: {
        hypeEnabled: boolean;
        marketplaceDecoration: string | null;
        portfolioDecoration: string | null;
        premiumActive: boolean;
        /** ISO. */
        premiumExpiresAt: string | null;
        balances: { vinyls: number; vinTokens: number };
    } | null;
    /** The full public catalog, independent of what the reader owns. */
    decorationCatalog: CurrencyDecorationPack[];
    balances: {
        vinTokens: number;
        vinyls: number;
        /** Pre-formatted, because the page prints these two directly. */
        vinTokensLabel: string;
        vinylsLabel: string;
    };
    premium: {
        active: boolean;
        /** Raw, as the snapshot stores it; the route converts to ISO. */
        expiresAt: string | null;
    };
    hype: {
        /** HYPE_MODE_NAME — the product name, used in headings and copy. */
        name: string;
        /** HYPE_WIFI_WARNING. */
        wifiWarning: string;
        unlocked: boolean;
        /** The reader's price, which is the snapshot's or the catalog default. */
        cost: number;
        /** HYPE_UNLOCK_COST, the catalog default the client falls back to. */
        defaultCost: number;
    };
    /** VINTOKEN_EXCHANGE_RATE — Vinyls per VinToken. */
    vinylExchangeRate: number;
    stripe: {
        enabled: boolean;
        catalog: {
            vinTokens: CurrencyVinTokenPack[];
            premium: CurrencyPremiumPack[];
            orgPlans: Record<string, unknown>[];
        };
    };
    robux: {
        enabled: boolean;
        packs: CurrencyRobuxPack[];
        warningMessage: string;
    };
    paymentState: CurrencyPaymentState;
};
