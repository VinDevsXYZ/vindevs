import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { recordMarketplaceSignal } from "@/services/MarketplaceSignalService";

const resolvePostId = (req: Request) =>
    typeof req.body?.postId === "string"
        ? req.body.postId.trim()
        : typeof req.query.postId === "string"
          ? req.query.postId.trim()
          : "";

const resolveSessionKey = (req: Request) => {
    const header =
        typeof req.headers["x-vindevs-session-key"] === "string"
            ? req.headers["x-vindevs-session-key"]
            : "";
    const cookie =
        typeof req.headers.cookie === "string" ? req.headers.cookie : "";
    return header || cookie || req.ip || null;
};

export async function POST(req: Request, res: Response) {
    const postId = resolvePostId(req);
    if (!postId) {
        return res.status(400).json({ success: false, error: "Missing postId." });
    }

    const session = resolveSessionFromRequest(req);
    try {
        const result = await recordMarketplaceSignal({
            postId,
            signalType: "VIEW",
            actorId: session?.user?.id ?? null,
            sessionKey: resolveSessionKey(req),
            metadata: { source: "web" },
        });
        return res.json({ success: true, ...result });
    } catch (error) {
        console.error("Failed to record marketplace view:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to record view.",
        });
    }
}
