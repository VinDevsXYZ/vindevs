import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { getUserReviewTracking } from "@/services/ReviewStatusService";
import {
    MARKETPLACE_STATUSES,
    summarizeMarketplaceStatuses,
} from "@/services/MarketplaceStatusService";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    try {
        const items = await getUserReviewTracking(session.user.id);
        return res.json({
            success: true,
            statuses: MARKETPLACE_STATUSES,
            summary: summarizeMarketplaceStatuses(items.map((item) => item.status)),
            items,
        });
    } catch (error) {
        console.error("Failed to load review tracking:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to load review tracking.",
        });
    }
}
