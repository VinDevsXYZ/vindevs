import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { isAdmissionsEvaluator } from "@/services/AdmissionsService";
import { ensureSkillRolesForGuild } from "@/services/SkillRoleService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const { guildId } = req.body ?? {};
    if (!guildId || typeof guildId !== "string") {
        return res.status(400).json({ success: false, error: "Missing guildId." });
    }

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const hasAdmissionsAccess = await isAdmissionsEvaluator(session.user.id);

    if (!isSuperuser && !hasAdmissionsAccess) {
        return res.status(403).json({
            success: false,
            error: "Admissions Evaluators access required.",
        });
    }

    try {
        const result = await ensureSkillRolesForGuild(guildId);
        return res.json({
            success: true,
            message: result.message,
            created: result.created,
            updated: result.updated,
        });
    } catch (error: any) {
        console.error("Failed to seed skill roles:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Failed to create skill roles."
        });
    }
}
