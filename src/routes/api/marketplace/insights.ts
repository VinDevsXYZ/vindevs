import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { getMarketplaceInsights } from "@/services/MarketplaceSignalService";

export async function GET(req: Request, res: Response) {
    const postId =
        typeof req.query.postId === "string" ? req.query.postId.trim() : "";
    if (!postId) {
        return res.status(400).json({ success: false, error: "Missing postId." });
    }

    const session = resolveSessionFromRequest(req);
    try {
        const insights = await getMarketplaceInsights({
            postId,
            requesterId: session?.user?.id ?? null,
        });
        if (!insights) {
            return res.status(404).json({
                success: false,
                error: "Marketplace post not found.",
            });
        }
        return res.json({ success: true, insights });
    } catch (error) {
        console.error("Failed to load marketplace insights:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to load marketplace insights.",
        });
    }
}
