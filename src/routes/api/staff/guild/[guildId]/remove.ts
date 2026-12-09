import type { Request, Response } from "express";
import { container } from "@sapphire/framework";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff, getGuildById } from "@/services/GuildService";
import { markGuildRemoved } from "@/services/GuildRegistrationService";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    if (!canManageVinDevsStaff(session.user.id)) {
        return res.status(403).json({ success: false, error: "Only the superuser can remove guilds from setup." });
    }

    const guildId = String(req.params.guildId ?? "").trim();
    if (!guildId) {
        return res.status(400).json({ success: false, error: "Missing guildId." });
    }
    if (isHiddenGuildId(guildId)) {
        return res.status(404).json({ success: false, error: "Guild not found." });
    }

    const guild = await getGuildById(guildId);
    if (!guild) {
        return res.status(404).json({ success: false, error: "Guild is not registered in setup." });
    }

    const confirmGuildId = typeof req.body?.confirmGuildId === "string" ? req.body.confirmGuildId.trim() : "";
    if (confirmGuildId !== guildId) {
        return res.status(400).json({
            success: false,
            error: "Removal confirmation failed. Type the guild ID exactly to remove it.",
        });
    }

    try {
        await markGuildRemoved(guildId, session.user.id);
        const discordGuild =
            container.client.guilds.cache.get(guildId) ??
            (await container.client.guilds.fetch(guildId).catch(() => null));
        if (discordGuild) {
            await discordGuild.leave().catch((error) => {
                console.warn("Failed to leave removed guild:", guildId, error);
            });
        }

        return res.json({
            success: true,
            message: `Removed ${guild.name} from setup and scheduled it out of the network.`,
        });
    } catch (error: any) {
        console.error("Failed to remove guild from setup:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Failed to remove guild from setup.",
        });
    }
}
