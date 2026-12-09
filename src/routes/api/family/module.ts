import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { getFamilyConfig, setFamilyModuleEnabled } from "@/services/FamilyService";
import { isSuperuser } from "@/services/ExperienceService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    if (!isSuperuser(session.user.id)) {
        return res.status(403).json({
            success: false,
            error: "Only the superuser can update the family module.",
        });
    }

    try {
        const action = typeof req.body?.action === "string" ? req.body.action : "toggle";
        if (action === "toggle") {
            const current = await getFamilyConfig();
            const updated = await setFamilyModuleEnabled(
                session.user.id,
                !current.moduleEnabled
            );
            return res.json({ success: true, enabled: updated.moduleEnabled });
        }

        const enable = Boolean(req.body?.enable ?? req.body?.enabled ?? true);
        const updated = await setFamilyModuleEnabled(session.user.id, enable);
        return res.json({ success: true, enabled: updated.moduleEnabled });
    } catch (error: any) {
        return res.status(400).json({
            success: false,
            error: error?.message ?? "Failed to update family module.",
        });
    }
}
