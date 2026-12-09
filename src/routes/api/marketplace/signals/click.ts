import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { recordMarketplaceSignal } from "@/services/MarketplaceSignalService";

const text = (value: unknown, fallback: string) =>
    typeof value === "string" && value.trim() ? value.trim().slice(0, 80) : fallback;

export async function POST(req: Request, res: Response) {
    const postId = text(req.body?.postId, "");
    if (!postId) {
        return res.status(400).json({ success: false, error: "Missing postId." });
    }
    const session = resolveSessionFromRequest(req);
    try {
        const result = await recordMarketplaceSignal({
            postId,
            signalType: "CLICK",
            actorId: session?.user?.id ?? null,
            sessionKey: req.ip || null,
            metadata: {
                action: text(req.body?.action, "unknown"),
                source: text(req.body?.source, "marketplace"),
            },
        });
        return res.json({ success: true, ...result });
    } catch (error) {
        console.error("Failed to record marketplace click:", error);
        return res.status(500).json({ success: false, error: "Failed to record click." });
    }
}
