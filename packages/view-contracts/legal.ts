// JSON contracts consumed by the Express loaders and the Next.js legal pages.

export type LegalEntity = {
    /** Registered legal name, e.g. "Example Holdings Ltd". */
    legalName: string;
    /** Public trading name if it differs from the legal name. */
    tradingName: string | null;
    /** Country/state whose law governs and where the entity is registered. */
    jurisdiction: string | null;
    /** Companies-house style registration number. */
    companyNumber: string | null;
    /** VAT / GST / sales-tax registration number. */
    vatNumber: string | null;
    /** Registered postal address, one line per element. */
    address: string[];
    /** General contact address for legal notices. */
    contactEmail: string | null;
    /** Support address shown to buyers. */
    supportEmail: string | null;
};

export type TermsPlanRate = {
    amountUsd: number;
    days: number;
    seats: number;
    /** "first" is the rate for a member's first organization. */
    appliesTo: string;
};

export type TermsViewData = {
    entity: LegalEntity | null;
    /** Email formal notices actually reach; see the note in the loader. */
    noticeEmail: string;
    planRates: TermsPlanRate[];
    planOnSale: boolean;
    /** Why plans are not on sale, when they are not. */
    planUnavailableReason: string | null;
    tierLabels: {
        organization: string;
        workroom: string;
    };
    seats: { organization: number; workroom: number };
    planGraceDays: number;
    planCutoverAt: string;
    /** The site's own base URL, which clause 1 names. ctx.origin, not a
     *  Configuration read, so the model stays importable from the Next app. */
    siteUrl: string;
};

export type ImprintState = "published" | "partial" | "unpublished";

export type ImprintViewData = {
    state: ImprintState;
    entity: LegalEntity | null;
    /** Where a formal notice actually reaches someone. */
    noticeEmail: string;
    planSellable: boolean;
    siteUrl: string;
};

export type PrivacyViewData = {
    controllerName: string;
    contactEmail: string;
    siteUrl: string;
};

export const portfolioTerms = {
    heading: "Portfolio terms of service",
    intro: "These guidelines keep VinDevs portfolios safe, original, and professional.",
    clauses: [
        "Only upload assets you fully own or have the rights to distribute. Plagiarism or resale of stolen work results in an immediate ban.",
        "No offensive, NSFW, or otherwise disallowed content. VinDevs staff maintain final discretion on what is published.",
        "You grant VinDevs permission to display uploaded media on our sites and promotional channels.",
        "Keep contact information accurate. Marketplace and protected-deal automations rely on your portfolio details.",
        "Portfolios may be unpublished while a dispute or trust-and-safety review involving your account is open.",
    ],
    footer: "Questions? Reach out to VinDevs staff via the support request form or the servers.",
} as const;
