import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { fetchDiscordMember } from "@/services/secondProfileService";
import { container } from "@sapphire/framework";
import {
    ChannelType,
    PermissionFlagsBits,
    type GuildBasedChannel,
    type TextChannel,
} from "discord.js";

const ELIGIBLE_TYPES = new Set<ChannelType>([
    ChannelType.GuildText,
    ChannelType.GuildAnnouncement,
]);

const isTextSendableChannel = (
    channel: GuildBasedChannel | null
): channel is TextChannel => {
    if (!channel) return false;
    return ELIGIBLE_TYPES.has(channel.type as ChannelType);
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const guildIdRaw = req.query.guildId;
    const guildId =
        typeof guildIdRaw === "string" && guildIdRaw.trim().length > 0
            ? guildIdRaw.trim()
            : null;

    if (!guildId) {
        return res.status(400).json({
            success: false,
            error: "Missing guildId.",
        });
    }

    try {
        const member = await fetchDiscordMember(session.user.id, guildId);
        if (
            !member ||
            !member.permissions.has(PermissionFlagsBits.ManageChannels)
        ) {
            return res.status(403).json({
                success: false,
                error: "You do not have Manage Channels in this guild.",
            });
        }

        const guild =
            member.guild ??
            (await container.client.guilds.fetch(guildId).catch(() => null));
        if (!guild) {
            return res.status(404).json({
                success: false,
                error: "Guild not found.",
            });
        }

        const botMember =
            guild.members.me ??
            (await guild.members.fetchMe().catch(() => null));

        const allChannels = await guild.channels.fetch();
        const sendableChannels = Array.from(allChannels.values())
            .filter(isTextSendableChannel)
            .filter((channel) => {
                const viewerPerms = channel
                    .permissionsFor(member)
                    ?.has(PermissionFlagsBits.SendMessages);
                const botPerms = botMember
                    ? channel
                          .permissionsFor(botMember)
                          ?.has(PermissionFlagsBits.SendMessages)
                    : true;
                return Boolean(viewerPerms && botPerms);
            })
            .sort(
                (a, b) =>
                    (a.rawPosition ?? 0) - (b.rawPosition ?? 0) ||
                    a.id.localeCompare(b.id)
            )
            .map((channel) => ({
                id: channel.id,
                name: channel.name,
                type: channel.type,
                categoryId: channel.parentId ?? null,
            }));

        return res.json({
            success: true,
            channels: sendableChannels,
        });
    } catch (error) {
        console.error("Failed to load announcement channels:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to load channels for this guild.",
        });
    }
}
