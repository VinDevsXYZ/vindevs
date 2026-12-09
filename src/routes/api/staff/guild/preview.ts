import type { Request, Response } from "express";
import { container } from "@sapphire/framework";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff, getGuildById } from "@/services/GuildService";
import {
    createGuildRegistrationPreviewSession,
    isGuildRemoved,
} from "@/services/GuildRegistrationService";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";

const isValidSnowflake = (value: string) => /^\d{17,20}$/.test(value);

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    if (!canManageVinDevsStaff(session.user.id)) {
        return res.status(403).json({ success: false, error: "Only the superuser can preview guild registrations." });
    }

    const guildId = typeof req.body?.guildId === "string" ? req.body.guildId.trim() : "";
    const slug = typeof req.body?.slug === "string" ? req.body.slug.trim() : "";

    if (!isValidSnowflake(guildId)) {
        return res.status(400).json({ success: false, error: "Guild ID must be a Discord snowflake." });
    }
    if (isHiddenGuildId(guildId)) {
        return res.status(404).json({ success: false, error: "Guild not found." });
    }

    try {
        const guild =
            container.client.guilds.cache.get(guildId) ??
            (await container.client.guilds.fetch(guildId));
        if (!guild) {
            return res.status(404).json({ success: false, error: "Bot is not in that guild." });
        }

        const registeredGuild = await getGuildById(guildId);
        const removed = await isGuildRemoved(guildId);
        const token =
            registeredGuild && !removed
                ? null
                : createGuildRegistrationPreviewSession({
                      guildId,
                      requestedBy: session.user.id,
                      slug,
                  });

        return res.json({
            success: true,
            preview: {
                guildId: guild.id,
                guildName: guild.name,
                ownerId: (guild as any).ownerId ?? guild.ownerId ?? null,
                memberCount: guild.memberCount ?? null,
                iconUrl: guild.iconURL({ size: 128 }) ?? null,
                slug: slug || null,
                alreadyRegistered: Boolean(registeredGuild) && !removed,
                removed,
                token,
            },
        });
    } catch (error: any) {
        console.error("Failed to preview guild registration:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Failed to load guild preview.",
        });
    }
}
