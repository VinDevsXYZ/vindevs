import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    getSkillRoleLabel,
    listSkillRoles,
    userHasSkillRole,
} from "@/services/SkillRoleService";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    const userId =
        typeof req.query.userId === "string" && req.query.userId.trim().length
            ? req.query.userId.trim()
            : session?.user?.id ?? null;

    if (!userId) {
        return res.json({ success: true, roles: [] });
    }

    const uniqueKeys = Array.from(
        new Set(listSkillRoles().map((role) => role.key))
    );

    try {
        const checks = await Promise.all(
            uniqueKeys.map(async (key) => ({
                key,
                hasRole: await userHasSkillRole(userId, key),
            }))
        );
        const roles = checks
            .filter((entry) => entry.hasRole)
            .map((entry) => ({
                key: entry.key,
                label: getSkillRoleLabel(entry.key),
            }));

        return res.json({
            success: true,
            roles,
            authenticated: Boolean(session),
        });
    } catch (error) {
        console.error("Failed to resolve skill roles for user:", error);
        return res
            .status(500)
            .json({ success: false, error: "Unable to load skill roles." });
    }
}
