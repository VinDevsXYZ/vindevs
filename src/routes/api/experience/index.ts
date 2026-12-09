import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { getExperienceSnapshot } from "@/services/ExperienceService";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.json({
            success: true,
            authenticated: false,
            experience: null,
        });
    }

    try {
        const experience = await getExperienceSnapshot(session.user.id);
        return res.json({
            success: true,
            authenticated: true,
            experience,
        });
    } catch (error: any) {
        console.error("Failed to resolve experience snapshot:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Unable to load experience data.",
        });
    }
}
