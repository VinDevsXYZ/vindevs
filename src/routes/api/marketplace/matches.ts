import type { Request, Response } from "express";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import {
    fetchMarketplaceMatches,
    respondToMarketplaceMatch,
    type MarketplaceMatchResponse,
} from "@/services/MarketplaceSignalService";

const normalizeResponse = (value: unknown): MarketplaceMatchResponse | null => {
    if (typeof value !== "string") return null;
    const normalized = value.trim().toUpperCase();
    if (normalized === "YES" || normalized === "NO" || normalized === "HIDE") {
        return normalized;
    }
    return null;
};

export async function GET(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    try {
        const matches = await fetchMarketplaceMatches(session.user.id);
        return res.json({ success: true, matches });
    } catch (error) {
        console.error("Failed to load marketplace matches:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to load marketplace matches.",
        });
    }
}

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const postId =
        typeof req.body?.postId === "string" ? req.body.postId.trim() : "";
    const response = normalizeResponse(req.body?.response);
    if (!postId || !response) {
        return res.status(400).json({
            success: false,
            error: "postId and response are required.",
        });
    }

    try {
        const saved = await respondToMarketplaceMatch({
            userId: session.user.id,
            postId,
            response,
        });
        return res.json({ success: true, match: saved });
    } catch (error: any) {
        return res.status(400).json({
            success: false,
            error: error?.message ?? "Failed to save match response.",
        });
    }
}
