import { describe, expect, test } from "bun:test";
import {
    DEVEX_USD_PER_ROBUX,
    computeRobuxPayout,
    computeGamepassPriceForTargetUsd,
    computeVinylPurchase,
    robuxToUsd,
    usdToRobux,
} from "../src/services/MiddlemanService/payout";

describe("PayoutService", () => {
    test("robux payout applies Roblox 30% + VinDevs 8% then DevEx", () => {
        const b = computeRobuxPayout({ grossRobux: 1000 });
        expect(b.robloxFeeRobux).toBe(300);
        expect(b.afterRobloxRobux).toBe(700);
        expect(b.vinDevsFeeRobux).toBe(80);
        expect(b.netRobux).toBe(620);
        expect(b.netUsd).toBe(Number((620 * DEVEX_USD_PER_ROBUX).toFixed(2)));
        expect(b.takeHomePercent).toBe(62);
    });

    test("net never goes negative on tiny amounts", () => {
        const b = computeRobuxPayout({ grossRobux: 1 });
        expect(b.netRobux).toBeGreaterThanOrEqual(0);
    });

    test("DevEx conversion is reversible within rounding", () => {
        expect(robuxToUsd(100000)).toBe(350);
        expect(usdToRobux(350)).toBe(100000);
    });

    test("reverse gamepass pricing lands on the target net USD", () => {
        const target = robuxToUsd(620); // == 2.17
        const { grossRobux, breakdown } = computeGamepassPriceForTargetUsd({
            targetUsd: target,
        });
        expect(grossRobux).toBe(1000);
        expect(breakdown.netUsd).toBeGreaterThanOrEqual(target - 0.01);
    });

    test("vinyl purchase deducts the VinDevs fee", () => {
        const v = computeVinylPurchase({ spendRobux: 1000 });
        expect(v.vinDevsFeeRobux).toBe(80);
        expect(v.creditedRobux).toBe(920);
        expect(v.vinylsCredited).toBe(920);
    });

    test("custom VinDevs fee overrides the default", () => {
        const b = computeRobuxPayout({ grossRobux: 1000, vinDevsFeePercent: 0 });
        expect(b.vinDevsFeeRobux).toBe(0);
        expect(b.netRobux).toBe(700);
    });
});
