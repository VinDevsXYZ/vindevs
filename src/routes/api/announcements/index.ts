import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { fetchDiscordMember } from "@/services/secondProfileService";
import { container } from "@sapphire/framework";
import {
    PermissionFlagsBits,
    type TextChannel,
} from "discord.js";
import {
    buildAnnouncementEmbed,
    buildAnnouncementComponents,
} from "@/utils/embeds/AnnouncementEmbed";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";

const sanitize = (value: unknown, max = 1024) =>
    typeof value === "string" ? value.trim().slice(0, max) : "";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const access = await resolveStaffAccessSnapshot(session.user.id);
    const canAccessAnnouncements = hasDepartment(access, "administration");
    if (!canAccessAnnouncements) {
        return res.status(403).json({
            success: false,
            error: "Administration access required.",
        });
    }

    const {
        guildId,
        channelId,
        title,
        summary,
        details,
        footer,
        color,
        ctaLabel,
        ctaUrl,
    } = req.body ?? {};

    if (typeof guildId !== "string" || !guildId.length) {
        return res.status(400).json({ success: false, error: "Missing guildId." });
    }

    if (typeof channelId !== "string" || !channelId.length) {
        return res
            .status(400)
            .json({ success: false, error: "Missing channelId." });
    }

    if (typeof title !== "string" || !title.trim().length) {
        return res.status(400).json({ success: false, error: "Title is required." });
    }

    const member = await fetchDiscordMember(session.user.id, guildId);
    if (!member || !member.permissions.has(PermissionFlagsBits.ManageChannels)) {
        return res.status(403).json({
            success: false,
            error: "You do not have permission to send announcements in this guild.",
        });
    }

    try {
        const client = container.client;
        const channel = (await client.channels.fetch(channelId)) as TextChannel | null;
        if (!channel || channel.guildId !== guildId || !channel.isTextBased()) {
            return res.status(400).json({
                success: false,
                error: "Invalid channel.",
            });
        }

        const embed = buildAnnouncementEmbed({
            title: sanitize(title, 256),
            summary: sanitize(summary, 1024) || null,
            details: sanitize(details, 4000) || null,
            footer: sanitize(footer, 128) || null,
            color: typeof color === "string" ? color : undefined,
            authorLabel: member.displayName,
        });

        const components = buildAnnouncementComponents({
            ctaLabel: sanitize(ctaLabel, 80) || undefined,
            ctaUrl:
                typeof ctaUrl === "string" && ctaUrl.trim().length
                    ? ctaUrl.trim()
                    : undefined,
        });

        const message = await channel.send({
            embeds: [embed],
            components,
        });

        return res.json({
            success: true,
            messageId: message.id,
            messageUrl: message.url,
        });
    } catch (error) {
        console.error("Failed to send announcement:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to send announcement. Please try again later.",
        });
    }
}
