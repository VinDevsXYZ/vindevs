import type { Request, Response } from "express";
import { container } from "@sapphire/framework";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff, ensureGuild } from "@/services/GuildService";
import {
    consumeGuildRegistrationPreviewSession,
    restoreRemovedGuild,
} from "@/services/GuildRegistrationService";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    if (!canManageVinDevsStaff(session.user.id)) {
        return res.status(403).json({ success: false, error: "Only the superuser can register guilds." });
    }

    const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    if (!token) {
        return res.status(400).json({ success: false, error: "Missing approval token." });
    }

    const preview = consumeGuildRegistrationPreviewSession({
        token,
        requestedBy: session.user.id,
    });
    if (!preview) {
        return res.status(400).json({ success: false, error: "Preview expired. Generate a new preview before approving." });
    }
    if (isHiddenGuildId(preview.guildId)) {
        return res.status(404).json({ success: false, error: "Guild not found." });
    }

    try {
        const guild =
            container.client.guilds.cache.get(preview.guildId) ??
            (await container.client.guilds.fetch(preview.guildId));
        if (!guild) {
            return res.status(404).json({ success: false, error: "Bot is not in that guild anymore." });
        }

        await restoreRemovedGuild(guild.id);
        const record = await ensureGuild({
            id: guild.id,
            name: guild.name,
            ownerId: (guild as any).ownerId ?? guild.ownerId ?? null,
            slug: preview.slug ?? undefined,
        });

        return res.json({
            success: true,
            guild: {
                id: record.id,
                name: record.name,
                slug: record.slug,
            },
        });
    } catch (error: any) {
        console.error("Failed to approve guild registration:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Failed to register guild.",
        });
    }
}
