import { MIDDLEMAN_PLATFORM_FEE_PERCENT } from "@/services/MiddlemanService/policy";

/**
 * Net-profit math for Roblox-funded deals.
 *
 * When a client pays through a group gamepass, three cuts apply before the
 * developer can cash out via DevEx:
 *   1. Roblox marketplace fee (30% of the gamepass price stays with Roblox).
 *   2. VinDevs platform fee (protected-checkout fee).
 *   3. DevEx conversion (Robux → USD at the published rate) on cash-out.
 *
 * Every rate is a named constant so it can be updated in one place when Roblox
 * changes DevEx or the platform fee moves.
 */

// Roblox DevEx: 100,000 Robux = $350 USD → $0.0035 per Robux.
export const DEVEX_USD_PER_ROBUX = 0.0035;
// Roblox keeps 30% of any gamepass / marketplace sale.
export const ROBLOX_MARKETPLACE_FEE_PERCENT = 30;
// Internal "Vinyls" currency, configurable; tune to match VinDevs economics.
export const VINYL_PER_ROBUX = 1;

const round = (value: number) => Math.round(value);
const round2 = (value: number) => Number(value.toFixed(2));

export type RobuxPayoutBreakdown = {
    grossRobux: number;
    robloxFeePercent: number;
    robloxFeeRobux: number;
    afterRobloxRobux: number;
    vinDevsFeePercent: number;
    vinDevsFeeRobux: number;
    netRobux: number;
    devexRate: number;
    netUsd: number;
    grossUsdEquivalent: number;
    /** Share of the gross the developer actually keeps, 0-100. */
    takeHomePercent: number;
};

export const robuxToUsd = (robux: number) =>
    round2(Math.max(0, robux) * DEVEX_USD_PER_ROBUX);

export const usdToRobux = (usd: number) =>
    round(Math.max(0, usd) / DEVEX_USD_PER_ROBUX);

/**
 * Forward calculation: a client buys a `grossRobux` gamepass, what does the
 * developer net after Roblox tax, VinDevs fee, and DevEx?
 */
export const computeRobuxPayout = (input: {
    grossRobux: number;
    vinDevsFeePercent?: number;
}): RobuxPayoutBreakdown => {
    const grossRobux = Math.max(0, round(input.grossRobux));
    const vinDevsFeePercent = input.vinDevsFeePercent ?? MIDDLEMAN_PLATFORM_FEE_PERCENT;

    const robloxFeeRobux = round((grossRobux * ROBLOX_MARKETPLACE_FEE_PERCENT) / 100);
    const afterRobloxRobux = grossRobux - robloxFeeRobux;
    const vinDevsFeeRobux = round((grossRobux * vinDevsFeePercent) / 100);
    const netRobux = Math.max(0, afterRobloxRobux - vinDevsFeeRobux);

    return {
        grossRobux,
        robloxFeePercent: ROBLOX_MARKETPLACE_FEE_PERCENT,
        robloxFeeRobux,
        afterRobloxRobux,
        vinDevsFeePercent,
        vinDevsFeeRobux,
        netRobux,
        devexRate: DEVEX_USD_PER_ROBUX,
        netUsd: robuxToUsd(netRobux),
        grossUsdEquivalent: robuxToUsd(grossRobux),
        takeHomePercent: grossRobux > 0 ? round2((netRobux / grossRobux) * 100) : 0,
    };
};

/**
 * Reverse calculation: the developer should net `targetUsd`, how large must
 * the gamepass be (in Robux) so that after every cut the cash-out matches?
 */
export const computeGamepassPriceForTargetUsd = (input: {
    targetUsd: number;
    vinDevsFeePercent?: number;
}) => {
    const vinDevsFeePercent = input.vinDevsFeePercent ?? MIDDLEMAN_PLATFORM_FEE_PERCENT;
    const keepFraction =
        (100 - ROBLOX_MARKETPLACE_FEE_PERCENT - vinDevsFeePercent) / 100;
    const targetNetRobux = usdToRobux(Math.max(0, input.targetUsd));
    const grossRobux =
        keepFraction > 0 ? Math.ceil(targetNetRobux / keepFraction) : 0;
    return {
        grossRobux,
        breakdown: computeRobuxPayout({ grossRobux, vinDevsFeePercent }),
    };
};

export type VinylPurchaseBreakdown = {
    spendRobux: number;
    vinDevsFeePercent: number;
    vinDevsFeeRobux: number;
    creditedRobux: number;
    vinylsCredited: number;
    rate: number;
};

/**
 * Buying internal Vinyls with Robux, same fee model, configurable rate.
 */
export const computeVinylPurchase = (input: {
    spendRobux: number;
    vinDevsFeePercent?: number;
}): VinylPurchaseBreakdown => {
    const spendRobux = Math.max(0, round(input.spendRobux));
    const vinDevsFeePercent = input.vinDevsFeePercent ?? MIDDLEMAN_PLATFORM_FEE_PERCENT;
    const vinDevsFeeRobux = round((spendRobux * vinDevsFeePercent) / 100);
    const creditedRobux = Math.max(0, spendRobux - vinDevsFeeRobux);
    return {
        spendRobux,
        vinDevsFeePercent,
        vinDevsFeeRobux,
        creditedRobux,
        vinylsCredited: creditedRobux * VINYL_PER_ROBUX,
        rate: VINYL_PER_ROBUX,
    };
};

export const formatRobux = (robux: number) =>
    `${Math.round(robux).toLocaleString("en-US")} R$`;

export const formatPayoutUsd = (usd: number) =>
    `$${usd.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    })}`;
