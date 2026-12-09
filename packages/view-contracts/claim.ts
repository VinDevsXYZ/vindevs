/**
 * /claim — redeem a reward code, and for a superuser, manage the codes.
 *
 * The superuser half of this page is gated in the loader, not the template.
 * `codes` and `logs` are EMPTY for everyone else, so a non-superuser's view
 * model carries no code strings and no other account's redemption history —
 * which a template that merely declined to print them would still have handed
 * to anything reading the JSON.
 */

export type ClaimDecoration = {
    id: string;
    label: string;
    rarity: string;
    requiresPremium: boolean;
};

export type ClaimCodeRow = {
    code: string;
    title: string;
    /** "1,000 VinTokens, 2 overlays", already assembled. */
    rewards: string;
    /** "3 / 100" or "3 / unlimited". */
    usage: string;
    state: "Active" | "Inactive" | "Expired";
    expiresLabel: string;
    /** Drives both the row's label and the toggle that flips it. */
    active: boolean;
    allowRepeatRedemptions: boolean;
};

export type ClaimRedemptionLogRow = {
    id: string;
    createdAtLabel: string;
    code: string;
    userId: string;
    outcome: string;
    reason: string;
};

export type ClaimViewData = {
    superuser: boolean;
    balances: { vinTokens: number; vinyls: number };
    ownedDecorations: number;
    /** Seeded to the page so the client can name a decoration it just won. */
    decorations: ClaimDecoration[];
    codes: ClaimCodeRow[];
    logs: ClaimRedemptionLogRow[];
    /** Raw inputs for the shell's experience chrome. */
    experience: {
        hypeEnabled: boolean;
        marketplaceDecoration: string | null;
        portfolioDecoration: string | null;
        premiumActive: boolean;
        premiumExpiresAt: string | null;
    };
};
