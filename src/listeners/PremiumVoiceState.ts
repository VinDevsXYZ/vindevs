import { Listener } from "@sapphire/framework";
import { ChannelType, Events, type Guild, type VoiceState } from "discord.js";
import { getGuildPremiumVoiceConfig } from "@/services/GuildService";
import {
    archivePremiumVoiceRoomByChannel,
    ensurePremiumVoiceRoomActive,
    getPremiumVoiceMemberState,
    getPremiumVoiceRoomRecordByChannel,
    PremiumAccessError,
} from "@/services/PremiumService";

const scheduleArchiveIfEmpty = (guild: Guild, channelId: string) => {
    setTimeout(async () => {
        try {
            const channel = await guild.channels.fetch(channelId).catch(() => null);
            if (!channel || channel.type !== ChannelType.GuildVoice) return;
            if (channel.members.size > 0) return;
            await archivePremiumVoiceRoomByChannel(
                channelId,
                "Premium voice room archived (empty)"
            );
        } catch (error) {
            console.error("Failed to auto-archive premium voice room:", error);
        }
    }, 1000);
};

const clearRoomMute = async (state: VoiceState, roomId: string) => {
    const member = state.member;
    if (!member) return;
    const stored = await getPremiumVoiceMemberState(roomId, member.id);
    if (!stored) return;

    const tasks: Promise<unknown>[] = [];
    if (stored.muted && member.voice.serverMute) {
        tasks.push(member.voice.setMute(false, "Left premium voice room"));
    }
    if (stored.deafened && member.voice.serverDeaf) {
        tasks.push(member.voice.setDeaf(false, "Left premium voice room"));
    }
    if (tasks.length) {
        await Promise.allSettled(tasks);
    }
};

const applyRoomMute = async (state: VoiceState, roomId: string) => {
    const member = state.member;
    if (!member) return;
    const stored = await getPremiumVoiceMemberState(roomId, member.id);
    if (!stored) return;

    const tasks: Promise<unknown>[] = [];
    if (stored.muted && !member.voice.serverMute) {
        tasks.push(member.voice.setMute(true, "Premium voice room mute"));
    }
    if (stored.deafened && !member.voice.serverDeaf) {
        tasks.push(member.voice.setDeaf(true, "Premium voice room deaf"));
    }
    if (tasks.length) {
        await Promise.allSettled(tasks);
    }
};

export default class PremiumVoiceState extends Listener<typeof Events.VoiceStateUpdate> {
    public constructor(context: Listener.LoaderContext, options: Listener.Options) {
        super(context, {
            ...options,
            event: Events.VoiceStateUpdate,
        });
    }

    public async run(oldState: VoiceState, newState: VoiceState) {
        const member = newState.member ?? oldState.member;
        if (!member || member.user.bot) return;
        const guild = newState.guild;
        const oldChannelId = oldState.channelId;
        const newChannelId = newState.channelId;

        if (oldChannelId && oldChannelId !== newChannelId) {
            const oldRoom = await getPremiumVoiceRoomRecordByChannel(oldChannelId);
            if (oldRoom) {
                await clearRoomMute(oldState, oldRoom.id);
                scheduleArchiveIfEmpty(guild, oldChannelId);
            }
        }

        if (newChannelId) {
            const voiceConfig = await getGuildPremiumVoiceConfig(guild.id).catch(
                () => null
            );
            if (
                voiceConfig?.enabled &&
                voiceConfig.createChannelId &&
                newChannelId === voiceConfig.createChannelId
            ) {
                try {
                    const room = await ensurePremiumVoiceRoomActive(
                        member.id,
                        guild.id
                    );
                    if (room?.channelId && room.channelId !== newChannelId) {
                        await member.voice.setChannel(
                            room.channelId,
                            "Premium voice room requested"
                        );
                    }
                } catch (error) {
                    if (error instanceof PremiumAccessError) {
                        return;
                    }
                    console.error("Failed to spawn premium voice room:", error);
                }
                return;
            }
        }

        if (newChannelId && newChannelId !== oldChannelId) {
            const newRoom = await getPremiumVoiceRoomRecordByChannel(newChannelId);
            if (newRoom) {
                await applyRoomMute(newState, newRoom.id);
            }
        }
    }
}
