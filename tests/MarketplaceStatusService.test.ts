import { describe, expect, test } from "bun:test";
import {
    MARKETPLACE_STATUSES,
    formatMarketplaceWorkflowStatus,
    resolveMarketplaceStatus,
    summarizeMarketplaceStatuses,
} from "../src/services/MarketplaceStatusService";

describe("MarketplaceStatusService", () => {
    test("only exposes the five overall marketplace statuses", () => {
        expect(MARKETPLACE_STATUSES).toEqual([
            "Pending",
            "Under Review",
            "Approved",
            "Rejected",
            "Archived",
        ]);
    });

    test("maps workflow-specific states to an overall status", () => {
        expect(resolveMarketplaceStatus("Draft")).toBe("Pending");
        expect(resolveMarketplaceStatus("PENDING_REVIEW")).toBe("Under Review");
        expect(resolveMarketplaceStatus("Pending", { reviewerId: "reviewer" })).toBe(
            "Under Review"
        );
        expect(resolveMarketplaceStatus("APPROVED")).toBe("Approved");
        expect(resolveMarketplaceStatus("RevisionsRequired")).toBe("Rejected");
        expect(resolveMarketplaceStatus("Denied")).toBe("Rejected");
        expect(resolveMarketplaceStatus("Suspended")).toBe("Archived");
        expect(resolveMarketplaceStatus("Expired")).toBe("Archived");
    });

    test("formats raw workflow states for diagnostics", () => {
        expect(formatMarketplaceWorkflowStatus("PENDING_REVIEW")).toBe("Pending Review");
        expect(formatMarketplaceWorkflowStatus("RevisionsRequired")).toBe(
            "Revisions Required"
        );
    });

    test("summarizes all statuses including empty groups", () => {
        expect(
            summarizeMarketplaceStatuses(["Pending", "Approved", "Pending"])
        ).toEqual({
            Pending: 2,
            "Under Review": 0,
            Approved: 1,
            Rejected: 0,
            Archived: 0,
        });
    });
});
