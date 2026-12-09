import Configuration from "@/Configuration";

export type VinTokenPack = {
    id: string;
    label: string;
    tokens: number;
    amountUsd: number;
    description?: string;
    badge?: string;
    stripePriceId?: string;
    stripeMode?: "payment";
};

export type PremiumPack = {
    id: string;
    label: string;
    days: number;
    amountUsd: number;
    description?: string;
    badge?: string;
    stripePriceId?: string;
    stripeMode?: "payment" | "subscription";
};

/**
 * A rate for the organization plan.
 *
 * There is ONE product, a 12-month organization term, sold at a rate that
 * depends on the buyer's circumstances: the first organization anyone runs is
 * cheaper than the second and subsequent ones. That is a rate schedule, not a
 * discount, so nothing here makes a price-comparison claim and no struck-through
 * "was" price is ever rendered. (A reference price that was never actually
 * charged is deceptive under the FTC Guides Against Deceptive Pricing, 16 CFR
 * 233, and Art. 6a of the EU Price Indication Directive as amended by the
 * Omnibus Directive, this design avoids the question entirely.)
 *
 * Which rate applies is decided on the server from the owner's existing
 * organizations; see resolveOrgPlanRate. The client never chooses.
 */
export type OrgPlanPack = {
    id: string;
    label: string;
    /** Length of the term in days. Terms do not auto-renew. */
    days: number;
    amountUsd: number;
    /** Seats included, owner counted. */
    seats: number;
    /**
     * Which buyer this rate is for. "first" applies when the owner runs no
     * other organization; "additional" applies to every one after that.
     */
    appliesTo: "first" | "additional";
    description?: string;
    /** Plain-language statement of when this rate applies. Always shown. */
    eligibilityNote?: string;
    stripePriceId?: string;
    stripeMode?: "payment";
};

export type StripePack =
    | ({ type: "vintokens" } & VinTokenPack)
    | ({ type: "premium" } & PremiumPack)
    | ({ type: "org_plan" } & OrgPlanPack);

export type RobuxTaxBreakdown = {
    baseRobux: number;
    marketplaceTaxRate: number;
    marketplaceTaxRobux: number;
    devexTaxRate: number;
    devexTaxRobux: number;
    totalRobux: number;
};

export type RobuxVinTokenPack = {
    id: string;
    label: string;
    tokens: number;
    amountUsd: number;
    description?: string;
    badge?: string;
    gamePassId?: string;
    tax: RobuxTaxBreakdown;
};

const DEFAULT_VINTOKEN_PACKS: VinTokenPack[] = [
    {
        id: "starter",
        label: "Starter Pack",
        tokens: 250,
        amountUsd: 4.99,
    },
    {
        id: "boost",
        label: "Boost Pack",
        tokens: 600,
        amountUsd: 9.99,
        badge: "Popular",
    },
    {
        id: "vault",
        label: "Vault Pack",
        tokens: 1400,
        amountUsd: 19.99,
        badge: "Best value",
    },
];

const DEFAULT_PREMIUM_PACKS: PremiumPack[] = [
    {
        id: "premium-30",
        label: "Premium (30 days)",
        days: Configuration.premium.defaultTermDays ?? 30,
        amountUsd: Configuration.premium.monthlyPriceUsd ?? 9.99,
        badge: "Starter",
        description:
            "Unlock Focus Mode, private voice control, premium marketplace views, bookmarks, overlays, and Growth Studio (WIP).",
    },
    {
        id: "premium-90",
        label: "Premium (90 days)",
        days: 90,
        amountUsd: Number(((Configuration.premium.monthlyPriceUsd ?? 9.99) * 2.7).toFixed(2)),
        badge: "Creator",
        description:
            "Three months of premium workspace tools, portfolio capacity boosts, seller fee savings, and creator analytics.",
    },
    {
        id: "premium-365",
        label: "Premium (1 year)",
        days: 365,
        amountUsd: Number(((Configuration.premium.monthlyPriceUsd ?? 9.99) * 9.6).toFixed(2)),
        badge: "Best value",
        description:
            "A year of premium features for active sellers, staff operators, and creators who run their whole pipeline here.",
    },
];

/**
 * The organization plan's rate schedule. These are not two products and not a
 * menu: they are the same 12-month term, identical seats, identical days,
 * identical features, priced by whether the buyer already runs an
 * organization. resolveOrgPlanRate picks one on the server.
 *
 * Neither auto-renews. A 12-month term that simply ends carries none of the
 * negative-option obligations that recurring billing does (ROSCA 15 U.S.C.
 * 8403, the FTC negative-option rule, California's Automatic Renewal Law), and
 * it is also the only honest option here: the invoice.paid webhook branch only
 * knows how to renew game promotions, so a subscription would charge a second
 * year and deliver nothing.
 */
const DEFAULT_ORG_PLAN_PACKS: OrgPlanPack[] = [
    {
        id: "org-annual-first",
        label: "Organization",
        days: 365,
        amountUsd: 99,
        seats: 25,
        appliesTo: "first",
        eligibilityNote:
            "The rate for your first organization. Everyone gets it once.",
        description:
            "A public page, marketplace listings, protected deals in the organization's name, the knowledge graph, and 25 seats.",
    },
    {
        id: "org-annual-additional",
        label: "Organization",
        days: 365,
        amountUsd: 299,
        seats: 25,
        appliesTo: "additional",
        eligibilityNote:
            "The rate once you already run an organization. Each additional one is billed separately.",
        description:
            "A public page, marketplace listings, protected deals in the organization's name, the knowledge graph, and 25 seats.",
    },
];

const parsePackList = <T>(
    raw: string | null,
    fallback: T[],
    mapper: (value: any) => T | null
) => {
    if (!raw) return fallback;
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return fallback;
        const mapped = parsed.map(mapper).filter((item): item is T => Boolean(item));
        return mapped.length ? mapped : fallback;
    } catch {
        return fallback;
    }
};

const normalizeId = (value: unknown) =>
    typeof value === "string" ? value.trim() : "";

const normalizeString = (value: unknown) =>
    typeof value === "string" ? value.trim() : undefined;

const normalizeNumber = (value: unknown) => {
    const num = typeof value === "number" ? value : Number(value);
    return Number.isFinite(num) ? num : null;
};
const clampRate = (value: number, fallback: number) => {
    if (!Number.isFinite(value)) return fallback;
    return Math.min(0.95, Math.max(0, value));
};

const mapVinTokenPack = (value: any): VinTokenPack | null => {
    const id = normalizeId(value?.id);
    const label = normalizeString(value?.label);
    const tokens = normalizeNumber(value?.tokens);
    const amountUsd = normalizeNumber(value?.amountUsd);
    if (!id || !label || !tokens || !amountUsd) return null;
    return {
        id,
        label,
        tokens: Math.max(1, Math.round(tokens)),
        amountUsd: Math.max(0.5, Number(amountUsd.toFixed(2))),
        description: normalizeString(value?.description),
        badge: normalizeString(value?.badge),
        stripePriceId: normalizeString(value?.stripePriceId ?? value?.priceId),
        stripeMode: "payment",
    };
};

const mapPremiumPack = (value: any): PremiumPack | null => {
    const id = normalizeId(value?.id);
    const label = normalizeString(value?.label);
    const days = normalizeNumber(value?.days);
    const amountUsd = normalizeNumber(value?.amountUsd);
    if (!id || !label || !days || !amountUsd) return null;
    return {
        id,
        label,
        days: Math.max(1, Math.round(days)),
        amountUsd: Math.max(0.5, Number(amountUsd.toFixed(2))),
        description: normalizeString(value?.description),
        badge: normalizeString(value?.badge),
        stripePriceId: normalizeString(value?.stripePriceId ?? value?.priceId),
        stripeMode:
            value?.stripeMode === "subscription" || value?.mode === "subscription"
                ? "subscription"
                : "payment",
    };
};

const mapOrgPlanPack = (value: any): OrgPlanPack | null => {
    const id = normalizeId(value?.id);
    const label = normalizeString(value?.label);
    const days = normalizeNumber(value?.days);
    const amountUsd = normalizeNumber(value?.amountUsd);
    const seats = normalizeNumber(value?.seats);
    if (!id || !label || !days || amountUsd === null) return null;
    return {
        id,
        label,
        days: Math.max(1, Math.round(days)),
        amountUsd: Math.max(0, Number(amountUsd.toFixed(2))),
        seats: Math.max(1, Math.round(seats ?? 25)),
        appliesTo: value?.appliesTo === "additional" ? "additional" : "first",
        description: normalizeString(value?.description),
        eligibilityNote: normalizeString(value?.eligibilityNote),
        stripePriceId: normalizeString(value?.stripePriceId ?? value?.priceId),
        stripeMode: "payment",
    };
};

let cachedVinTokenPacks: VinTokenPack[] | null = null;
let cachedPremiumPacks: PremiumPack[] | null = null;
let cachedOrgPlanPacks: OrgPlanPack[] | null = null;
let cachedRobuxVinTokenPacks: RobuxVinTokenPack[] | null = null;

export const getVinTokenPacks = () => {
    if (cachedVinTokenPacks) return cachedVinTokenPacks;
    cachedVinTokenPacks = parsePackList(
        Configuration.thirdParty.stripe.vinTokenPacks,
        DEFAULT_VINTOKEN_PACKS,
        mapVinTokenPack
    );
    return cachedVinTokenPacks;
};

export const getPremiumPacks = () => {
    if (cachedPremiumPacks) return cachedPremiumPacks;
    cachedPremiumPacks = parsePackList(
        Configuration.thirdParty.stripe.premiumPacks,
        DEFAULT_PREMIUM_PACKS,
        mapPremiumPack
    );
    return cachedPremiumPacks;
};

export const getOrgPlanPacks = () => {
    if (cachedOrgPlanPacks) return cachedOrgPlanPacks;
    cachedOrgPlanPacks = parsePackList(
        Configuration.thirdParty.stripe.orgPlanPacks,
        DEFAULT_ORG_PLAN_PACKS,
        mapOrgPlanPack
    );
    return cachedOrgPlanPacks;
};

export const getOrgPlanPackById = (packId: string) =>
    getOrgPlanPacks().find((pack) => pack.id === packId) ?? null;

/**
 * The rate for a buyer who runs no other organization, and the rate for one who
 * does. Either may be absent if the catalog is overridden badly, so callers must
 * handle null rather than assume both exist.
 */
export const getOrgPlanPackFor = (appliesTo: "first" | "additional") =>
    getOrgPlanPacks().find((pack) => pack.appliesTo === appliesTo) ?? null;

/**
 * Both rates, cheapest first, for a page that explains the schedule. This is
 * NOT a menu to choose from: which one a given buyer pays is decided by
 * resolveOrgPlanRate on the server.
 */
export const getOrgPlanRateCard = () =>
    [getOrgPlanPackFor("first"), getOrgPlanPackFor("additional")].filter(
        (pack): pack is OrgPlanPack => Boolean(pack),
    );

/** The headline price: what someone with no organization yet would pay. */
export const getOrgPlanEntryPack = () =>
    getOrgPlanPackFor("first") ?? getOrgPlanPacks()[0] ?? null;

const parseGamePassMap = (raw: string | null) => {
    if (!raw) return new Map<string, string>();
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return new Map<string, string>();
        }
        const entries = Object.entries(parsed as Record<string, unknown>)
            .map(([packId, gamePassId]) => [
                packId.trim(),
                typeof gamePassId === "string"
                    ? gamePassId.trim()
                    : String(gamePassId ?? "").trim(),
            ] as const)
            .filter(([packId, gamePassId]) => packId.length && gamePassId.length);
        return new Map<string, string>(entries);
    } catch {
        return new Map<string, string>();
    }
};

const roundRobux = (value: number) => {
    if (!Number.isFinite(value) || value <= 0) return 1;
    return Math.max(1, Math.ceil(value));
};

const buildRobuxTaxBreakdown = (amountUsd: number): RobuxTaxBreakdown => {
    const usdPerRobux = Math.max(
        0.0001,
        Configuration.thirdParty.robuxPayments.usdPerRobux ?? 0.0035
    );
    const marketplaceTaxRate = clampRate(
        Configuration.thirdParty.robuxPayments.marketplaceTaxRate ?? 0.3,
        0.3
    );
    const devexTaxRate = clampRate(
        Configuration.thirdParty.robuxPayments.devexTaxRate ?? 0.2,
        0.2
    );

    const baseRobux = roundRobux(amountUsd / usdPerRobux);
    const withMarketplaceTax = roundRobux(
        baseRobux / Math.max(0.05, 1 - marketplaceTaxRate)
    );
    const totalRobux = roundRobux(
        withMarketplaceTax / Math.max(0.05, 1 - devexTaxRate)
    );

    return {
        baseRobux,
        marketplaceTaxRate,
        marketplaceTaxRobux: Math.max(0, withMarketplaceTax - baseRobux),
        devexTaxRate,
        devexTaxRobux: Math.max(0, totalRobux - withMarketplaceTax),
        totalRobux,
    };
};

export const getRobuxVinTokenPacks = () => {
    if (cachedRobuxVinTokenPacks) return cachedRobuxVinTokenPacks;
    const gamePassMap = parseGamePassMap(
        Configuration.thirdParty.robuxPayments.gamePassMap
    );
    cachedRobuxVinTokenPacks = getVinTokenPacks().map((pack) => ({
        id: pack.id,
        label: pack.label,
        tokens: pack.tokens,
        amountUsd: pack.amountUsd,
        description: pack.description,
        badge: pack.badge,
        gamePassId: gamePassMap.get(pack.id) ?? undefined,
        tax: buildRobuxTaxBreakdown(pack.amountUsd),
    }));
    return cachedRobuxVinTokenPacks;
};

export const getRobuxVinTokenPackById = (packId: string) =>
    getRobuxVinTokenPacks().find((pack) => pack.id === packId) ?? null;

export const resolveRobuxPackByGamePassId = (gamePassId: string) =>
    getRobuxVinTokenPacks().find((pack) => pack.gamePassId === gamePassId) ?? null;

export const getRobuxWarningMessage = () =>
    Configuration.thirdParty.robuxPayments.warningMessage;

export const getStripeCatalog = () => ({
    vinTokens: getVinTokenPacks(),
    premium: getPremiumPacks(),
    orgPlans: getOrgPlanPacks(),
});

export const getStripePackById = (packId: string): StripePack | null => {
    const vinPack = getVinTokenPacks().find((pack) => pack.id === packId);
    if (vinPack) return { type: "vintokens", ...vinPack };
    const premiumPack = getPremiumPacks().find((pack) => pack.id === packId);
    if (premiumPack) return { type: "premium", ...premiumPack };
    const orgPack = getOrgPlanPacks().find((pack) => pack.id === packId);
    if (orgPack) return { type: "org_plan", ...orgPack };
    return null;
};
