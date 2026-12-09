import type { Request, Response } from "express";
import { getCommunityImprovementLeaderboard } from "@/services/CommunityImprovementEventService";

export async function GET(req: Request, res: Response) {
    const eventId =
        typeof req.query.eventId === "string" ? req.query.eventId.trim() : null;
    const leaderboard = await getCommunityImprovementLeaderboard(eventId);
    return res.json({ success: true, ...leaderboard });
}
