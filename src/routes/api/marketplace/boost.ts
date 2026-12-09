import type { Request, Response } from "express";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { boostMarketplacePost } from "@/services/MarketplaceSignalService";

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const postId =
        typeof req.body?.postId === "string" ? req.body.postId.trim() : "";
    const tier = typeof req.body?.tier === "string" ? req.body.tier.trim() : "standard";
    if (!postId) {
        return res.status(400).json({ success: false, error: "Missing postId." });
    }

    try {
        const boost = await boostMarketplacePost({
            postId,
            userId: session.user.id,
            tier,
        });
        return res.json({ success: true, boost });
    } catch (error: any) {
        return res.status(400).json({
            success: false,
            error: error?.message ?? "Failed to boost listing.",
        });
    }
}
