import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { getCommunityImprovementClientConfig } from "@/services/CommunityImprovementEventService";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    const config = await getCommunityImprovementClientConfig(Boolean(session));
    return res.json({ success: true, ...config });
}
