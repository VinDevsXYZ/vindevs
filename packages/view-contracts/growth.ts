/**
 * /staff/growth — the VinGrowth executive dashboard.
 *
 * Internal, administration-only, and never indexed. The money on this page is
 * Stripe-verified completed payments only (see revenueTruth.ts); anything an AI
 * seat estimates is labelled as an estimate wherever it is shown, and must stay
 * labelled on any surface that renders this model.
 */

export type GrowthSeat = {
    key: string;
    name: string;
    title: string;
    provider: string;
};

/** One standing question, with the newest live recommendation against it. */
export type GrowthStandingItem = {
    category: string;
    label: string;
    title: string | null;
    /** "Confidence 72% - est. $1,200.00/mo", already assembled. */
    detail: string | null;
};

/** One thing the planner says is missing, with how much it matters. */
export type GrowthGap = { area: string; gap: string; severity: string };

export type GrowthViewData = {
    /**
     * The newest stored briefing row, or null when none has been generated.
     * VinGrowthService owns its columns, so this surface reads it as a record
     * rather than restating a schema it does not control.
     */
    briefing: Record<string, unknown> | null;
    revenue: { totalUsd: number } & Record<string, unknown>;
    gaps: GrowthGap[];
    standing: GrowthStandingItem[];
    seats: GrowthSeat[];
    signals: unknown[];
    openTasks: number;
};
