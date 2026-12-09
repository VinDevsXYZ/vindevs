import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { detectHiringIntent } from "@/services/PublicKnowledgeService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Sign in to use Intent Assist." });
    }

    const body = String(req.body?.body ?? "").trim();
    if (body.length < 2) {
        return res.json({
            success: true,
            intent: detectHiringIntent(""),
        });
    }

    return res.json({
        success: true,
        feature: "Intent Assist",
        intent: detectHiringIntent(body),
    });
}
