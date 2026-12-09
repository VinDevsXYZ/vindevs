import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    canManageVinDevsStaff,
    getGuildById,
} from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { container } from "@sapphire/framework";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const { guildId, memberId, action } = req.body ?? {};
    if (!guildId || typeof guildId !== "string") {
        return res.status(400).json({
            success: false,
            error: "Missing guildId.",
        });
    }

    if (!memberId || typeof memberId !== "string") {
        return res.status(400).json({
            success: false,
            error: "Missing memberId.",
        });
    }

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const access = await resolveStaffAccessSnapshot(session.user.id);
    const hasAdminAccess =
        isSuperuser ||
        hasDepartment(access, "administration", { guildId });

    if (!hasAdminAccess) {
        return res.status(403).json({
            success: false,
            error: "Administration access required.",
        });
    }

    const guildRecord = await getGuildById(guildId);
    if (!guildRecord || !guildRecord.staffRoleId) {
        return res.status(400).json({
            success: false,
            error: "Staff role is not configured for this guild.",
        });
    }

    try {
        const discordGuild =
            container.client.guilds.cache.get(guildId) ??
            (await container.client.guilds.fetch(guildId));
        if (!discordGuild) {
            throw new Error("Guild not found in Discord.");
        }

        const member =
            discordGuild.members.cache.get(memberId) ??
            (await discordGuild.members.fetch(memberId));
        if (!member) {
            return res.status(404).json({
                success: false,
                error: "Discord member not found.",
            });
        }

        if (action === "remove") {
            await member.roles.remove(guildRecord.staffRoleId).catch((error) => {
                throw new Error(
                    `Failed to remove staff role from member: ${String(error)}`
                );
            });

            return res.json({
                success: true,
                message: "Staff role removed from member.",
            });
        }

        await member.roles.add(guildRecord.staffRoleId).catch((error) => {
            throw new Error(
                `Failed to assign staff role to member: ${String(error)}`
            );
        });

        return res.json({
            success: true,
            message: "Member promoted to staff successfully.",
        });
    } catch (error: any) {
        console.error("Failed to manage staff member:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Failed to update staff role.",
        });
    }
}
