import { describe, expect, test } from "bun:test";
import { canGrantCommunityImprovementReward, hasAcceptedCommunityImprovementEvaluation, hasImplementedCommunityImprovementEvaluation } from "./status";

describe("community improvement evaluation status", () => {
    test("does not count accepted status without a reviewed evaluation", () => {
        expect(
            hasAcceptedCommunityImprovementEvaluation({
                status: "ACCEPTED",
                acceptedAt: new Date("2026-06-27T00:00:00.000Z"),
                reviewedAt: null
            })
        ).toBe(false);
    });

    test("counts accepted status only with reviewed and accepted timestamps", () => {
        const submission = {
            status: "ACCEPTED",
            acceptedAt: new Date("2026-06-27T00:00:00.000Z"),
            reviewedAt: new Date("2026-06-27T00:05:00.000Z")
        };

        expect(hasAcceptedCommunityImprovementEvaluation(submission)).toBe(true);
        expect(canGrantCommunityImprovementReward(submission)).toBe(true);
    });

    test("does not turn reward-only legacy status into acceptance", () => {
        expect(
            hasAcceptedCommunityImprovementEvaluation({
                status: "REWARDED",
                acceptedAt: null,
                reviewedAt: new Date("2026-06-27T00:05:00.000Z")
            })
        ).toBe(false);
    });

    test("counts implemented only after reviewed implementation", () => {
        expect(
            hasImplementedCommunityImprovementEvaluation({
                status: "IMPLEMENTED",
                implementedAt: new Date("2026-06-27T00:10:00.000Z"),
                reviewedAt: null
            })
        ).toBe(false);

        expect(
            hasImplementedCommunityImprovementEvaluation({
                status: "IMPLEMENTED",
                implementedAt: new Date("2026-06-27T00:10:00.000Z"),
                reviewedAt: new Date("2026-06-27T00:05:00.000Z")
            })
        ).toBe(true);
    });
});
