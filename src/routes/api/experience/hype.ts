import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { HYPE_WIFI_WARNING } from "@/services/ExperienceService/catalog";
import {
    setHypeModeEnabled,
    unlockHypeMode,
} from "@/services/ExperienceService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const action = typeof req.body?.action === "string" ? req.body.action : "toggle";

    try {
        const experience =
            action === "unlock"
                ? await unlockHypeMode(session.user.id)
                : await setHypeModeEnabled(
                      session.user.id,
                      Boolean(req.body?.enable ?? req.body?.enabled ?? true)
                  );

        return res.json({
            success: true,
            warning: HYPE_WIFI_WARNING,
            experience,
        });
    } catch (error: any) {
        const message = error?.message ?? "Unable to update Theme Mode.";
        const status =
            typeof message === "string" &&
            (message.toLowerCase().includes("unlock") ||
                message.toLowerCase().includes("cost"))
                ? 402
                : 400;
        return res.status(status).json({
            success: false,
            error: message,
        });
    }
}
