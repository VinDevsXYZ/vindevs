import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { getNextBestAction } from "@/services/NextActionService";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    try {
        const nextAction = await getNextBestAction(session.user.id);
        return res.json({ success: true, nextAction });
    } catch (error) {
        console.error("Failed to resolve next best action:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to resolve next best action.",
        });
    }
}
