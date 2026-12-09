/**
 * Moon reputation: the one definition of the phase scale and the one way a
 * score is written as text.
 *
 * This table was copy-pasted into four routes (the portfolios directory, the
 * published portfolio, the portfolio rating API, and the case rating API), and
 * the score formatting had already drifted three ways across them,
 * `toFixed(1)` on directory cards, `toFixed(2)` in their tooltips, `toFixed(2)`
 * again in the published page's client script. Same number, three renderings,
 * depending on which screen you were looking at.
 */

export type MoonPhase = {
    score: number;
    icon: string;
    label: string;
};

export const MOON_PHASES: readonly MoonPhase[] = [
    { score: 1, icon: "🌑", label: "New Moon" },
    { score: 2, icon: "🌒", label: "Crescent Moon" },
    { score: 3, icon: "🌓", label: "Half Moon" },
    { score: 4, icon: "🌔", label: "Gibbous Moon" },
    { score: 5, icon: "🌕", label: "Full Moon" },
] as const;

export const MOON_SCORE_MIN = 1;
export const MOON_SCORE_MAX = 5;

/** Clamp any input to a whole phase score; unparseable values floor to 1. */
export const normalizeMoonScore = (value: unknown) => {
    const parsed =
        typeof value === "number"
            ? value
            : typeof value === "string"
              ? Number(value.trim())
              : NaN;
    if (!Number.isFinite(parsed)) return MOON_SCORE_MIN;
    return Math.max(
        MOON_SCORE_MIN,
        Math.min(MOON_SCORE_MAX, Math.trunc(parsed)),
    );
};

/** The phase a (possibly fractional) average rounds to. */
export const moonPhaseForScore = (score: number): MoonPhase | null => {
    if (!Number.isFinite(score)) return null;
    return (
        MOON_PHASES.find((entry) => entry.score === Math.round(score)) ?? null
    );
};

/**
 * Write a score the way a person would: `5`, not `5.00`. Decimals appear only
 * when the average actually carries one, so a perfect record reads as a clean
 * "5/5" instead of implying a precision the single rating behind it does not
 * have. Trailing zeros are dropped too, 4.50 is "4.5", 4.33 stays "4.33".
 */
export const formatMoonScore = (value: number | null | undefined) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    // Round first so float noise (4.999999) does not survive as a decimal.
    const rounded = Math.round(value * 100) / 100;
    return Number.isInteger(rounded)
        ? String(rounded)
        : String(rounded).replace(/0+$/, "").replace(/\.$/, "");
};

/** "5/5", the score with its scale, for anywhere the max is not implied. */
export const formatMoonScoreOutOfFive = (value: number | null | undefined) => {
    const score = formatMoonScore(value);
    return score === null ? null : `${score}/${MOON_SCORE_MAX}`;
};
