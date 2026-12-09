import type { Request, Response } from "express";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { recordMarketplaceTermsAcceptance } from "@/services/MarketplaceService/userData";

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const acceptedAt = await recordMarketplaceTermsAcceptance(
        session.user.id
    );
    if (!acceptedAt) {
        return res.status(500).json({
            success: false,
            error: "Failed to record marketplace terms acceptance.",
        });
    }

    return res.json({
        success: true,
        acceptedAt,
    });
}
