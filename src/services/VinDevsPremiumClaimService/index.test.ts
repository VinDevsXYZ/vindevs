import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { addCalendarMonths } from "./calendar.ts";

describe("addCalendarMonths", () => {
    test("grants exactly three calendar months", () => {
        const claimedAt = new Date("2026-06-07T14:30:00.000Z");
        assert.equal(
            addCalendarMonths(claimedAt, 3).toISOString(),
            "2026-09-07T14:30:00.000Z"
        );
    });

    test("clamps end-of-month claims to the target month", () => {
        const claimedAt = new Date("2025-11-30T08:15:00.000Z");
        assert.equal(
            addCalendarMonths(claimedAt, 3).toISOString(),
            "2026-02-28T08:15:00.000Z"
        );
    });
});
