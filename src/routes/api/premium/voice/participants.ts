import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import { container } from "@sapphire/framework";
import { ChannelType } from "discord.js";
import {
    listPremiumVoiceMemberStates,
    resolvePremiumVoiceAccess,
    setPremiumVoiceMemberState,
} from "@/services/PremiumService";

const resolveRoomRecord = async (roomId: string) => {
    return Prisma.premiumVoiceRoom.findFirst({ where: { id: roomId } });
};

const buildAvatarUrl = (member: { user: { displayAvatarURL: (options?: any) => string } }) =>
    member.user.displayAvatarURL({ extension: "png", size: 64 });

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    const roomId = typeof req.query.roomId === "string" ? req.query.roomId : "";
    if (!roomId) {
        return res
            .status(400)
            .json({ success: false, error: "Room ID is required." });
    }

    const record = await resolveRoomRecord(roomId);
    if (!record) {
        return res
            .status(404)
            .json({ success: false, error: "Voice room not found." });
    }

    const access = resolvePremiumVoiceAccess(record, session.user.id);
    if (!access.isOwner && !access.isController) {
        return res
            .status(403)
            .json({ success: false, error: "Room access denied." });
    }
    if (!access.canAccess && !access.isOwner) {
        return res
            .status(403)
            .json({ success: false, error: "Room access denied." });
    }

    const guild =
        container.client.guilds.cache.get(record.guildId) ??
        (await container.client.guilds.fetch(record.guildId).catch(() => null));
    if (!guild) {
        return res.json({ success: true, participants: [], access });
    }

    const channel =
        guild.channels.cache.get(record.channelId) ??
        (await guild.channels.fetch(record.channelId).catch(() => null));
    if (!channel || channel.type !== ChannelType.GuildVoice) {
        return res.json({ success: true, participants: [], access });
    }

    const members = Array.from(channel.members.values());
    const states = await listPremiumVoiceMemberStates(
        record.id,
        members.map((member) => member.id)
    );
    const stateMap = new Map(
        states.map((state) => [
            state.userId,
            { muted: state.muted, deafened: state.deafened },
        ])
    );

    const participants = members.map((member) => {
        const stored = stateMap.get(member.id) ?? { muted: false, deafened: false };
        return {
            id: member.id,
            displayName: member.displayName,
            username: member.user.username,
            avatarUrl: buildAvatarUrl(member),
            muted: stored.muted,
            deafened: stored.deafened,
            serverMuted: Boolean(member.voice.serverMute),
            serverDeafened: Boolean(member.voice.serverDeaf),
        };
    });

    return res.json({ success: true, participants, access });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    const roomId = typeof req.body?.roomId === "string" ? req.body.roomId : "";
    const targetId =
        typeof req.body?.targetId === "string" ? req.body.targetId : "";
    const muted = Boolean(req.body?.muted);
    const deafened = Boolean(req.body?.deafened);

    if (!roomId || !targetId) {
        return res.status(400).json({
            success: false,
            error: "Room ID and target ID are required.",
        });
    }

    const record = await resolveRoomRecord(roomId);
    if (!record) {
        return res
            .status(404)
            .json({ success: false, error: "Voice room not found." });
    }

    const access = resolvePremiumVoiceAccess(record, session.user.id);
    if (!access.isOwner && !access.isController) {
        return res
            .status(403)
            .json({ success: false, error: "Room access denied." });
    }
    if (!access.canAccess && !access.isOwner) {
        return res
            .status(403)
            .json({ success: false, error: "Room access denied." });
    }

    await setPremiumVoiceMemberState(record.id, targetId, { muted, deafened });

    const guild =
        container.client.guilds.cache.get(record.guildId) ??
        (await container.client.guilds.fetch(record.guildId).catch(() => null));
    const channel = guild
        ? guild.channels.cache.get(record.channelId) ??
          (await guild.channels.fetch(record.channelId).catch(() => null))
        : null;
    if (channel && channel.type === ChannelType.GuildVoice) {
        const targetMember = channel.members.get(targetId);
        if (targetMember) {
            if (muted && !targetMember.voice.serverMute) {
                await targetMember.voice.setMute(true, "Premium voice room mute");
            } else if (!muted && targetMember.voice.serverMute) {
                await targetMember.voice.setMute(false, "Premium voice room unmute");
            }

            if (deafened && !targetMember.voice.serverDeaf) {
                await targetMember.voice.setDeaf(true, "Premium voice room deaf");
            } else if (!deafened && targetMember.voice.serverDeaf) {
                await targetMember.voice.setDeaf(false, "Premium voice room undeaf");
            }
        }
    }

    return res.json({ success: true });
}
