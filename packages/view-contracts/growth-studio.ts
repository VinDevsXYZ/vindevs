/**
 * /profile/growth-studio — premium creator intelligence.
 *
 * Every number below is derived from the reader's OWN marketplace and
 * portfolio activity. None of it describes another account, and none of it is
 * a forecast of money: `suggestedPriceRange` is a positioning hint computed
 * from response counts and the creator score, not a prediction of earnings,
 * and any surface that renders it must not frame it as one.
 */

export type GrowthSignalTone = "primary" | "warning" | "info" | "neutral";

export type GrowthSignal = {
    system: string;
    title: string;
    body: string;
    confidence: string;
    tone: GrowthSignalTone;
    action?: string;
    href?: string;
};

export type GrowthIntelligence = {
    demandStrength: number;
    buyerInterest: number;
    creatorMomentumForecast: number;
    trustMomentum: number;
    suggestedPriceRange: { floorUsd: number; ceilingUsd: number };
    signals: GrowthSignal[];
};

export type GrowthStudioViewData = {
    /** Shape owned by PremiumService; passed through for the page's panels. */
    studio: Record<string, unknown>;
    premium: {
        active: boolean;
        /**
         * True when the only reason `active` is true is superuser status, not
         * a subscription. The badge says "Superuser access" rather than naming
         * a tier the account does not have.
         */
        viaSuperuser: boolean;
        expiresAt: string | null;
        monthlyUsd: number;
    };
    balances: { vinyls: number; vinTokens: number };
    score: {
        value: number;
        /** 0-100, clamped, for the meter. */
        percent: number;
        tone: "strong" | "steady" | "setup";
    };
    intelligence: GrowthIntelligence;
};
