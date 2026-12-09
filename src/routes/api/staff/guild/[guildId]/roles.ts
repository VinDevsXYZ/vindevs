import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff, getGuildById } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { container } from "@sapphire/framework";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";

const sanitizeRoleName = (value: string) => {
    const trimmed = value.trim();
    return trimmed.slice(0, 100);
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const guildId = req.params.guildId;
    if (!guildId) {
        return res.status(400).json({ success: false, error: "Missing guildId." });
    }
    if (isHiddenGuildId(guildId)) {
        return res.status(404).json({ success: false, error: "Guild not found." });
    }

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const access = await resolveStaffAccessSnapshot(session.user.id);
    const hasAdminAccess =
        isSuperuser ||
        hasDepartment(access, "administration", { guildId });
    if (!hasAdminAccess) {
        return res.status(403).json({ success: false, error: "Administration access required." });
    }

    const rawName = typeof req.body?.name === "string" ? req.body.name : "";
    const roleName = sanitizeRoleName(rawName);
    if (!roleName.length) {
        return res.status(400).json({ success: false, error: "Role name is required." });
    }

    try {
        const guildRecord = await getGuildById(guildId);
        if (!guildRecord) {
            return res.status(404).json({ success: false, error: "Guild is not registered in setup." });
        }

        const guild =
            container.client.guilds.cache.get(guildId) ??
            (await container.client.guilds.fetch(guildId));
        if (!guild) {
            return res.status(404).json({ success: false, error: "Guild not found in Discord." });
        }

        const role = await guild.roles.create({
            name: roleName,
            reason: `VinDevs dashboard role creation by ${session.user.username} (${session.user.id})`,
        });

        return res.json({
            success: true,
            roleId: role.id,
            roleName: `@${role.name}`,
        });
    } catch (error: any) {
        console.error("Failed to create guild role:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Failed to create role.",
        });
    }
}
