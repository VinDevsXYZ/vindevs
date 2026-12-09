import { Prisma } from "@/utils/prisma";
import type { Command } from "@sapphire/framework";
import {
    DiscordAPIError,
    GuildMember,
    PermissionFlagsBits,
    type PermissionResolvable,
} from "discord.js";
import { SendModlog } from "@/services/InfractionService/Infractions/Manager";

export type ModerationAction =
    | "ban"
    | "softban"
    | "kick"
    | "mute"
    | "warn"
    | "unban"
    | "unmute";

const ACTION_PERMISSION: Record<ModerationAction, PermissionResolvable> = {
    ban: PermissionFlagsBits.BanMembers,
    softban: PermissionFlagsBits.BanMembers,
    kick: PermissionFlagsBits.KickMembers,
    mute: PermissionFlagsBits.ModerateMembers,
    warn: PermissionFlagsBits.ManageMessages,
    unban: PermissionFlagsBits.BanMembers,
    unmute: PermissionFlagsBits.ModerateMembers,
};

const ACTION_LABEL: Record<ModerationAction, string> = {
    ban: "ban members",
    softban: "ban members",
    kick: "kick members",
    mute: "moderate members",
    warn: "manage messages",
    unban: "ban members",
    unmute: "moderate members",
};

export const validateModerationAction = async (options: {
    interaction: Command.ChatInputCommandInteraction;
    action: ModerationAction;
    target?: GuildMember | null;
    requireTarget?: boolean;
}) => {
    const { interaction, action, target, requireTarget = false } = options;
    if (!interaction.inGuild() || !interaction.guild) {
        return { ok: false as const, reason: "This command can only be used in a guild." };
    }

    const actor =
        interaction.member instanceof GuildMember
            ? interaction.member
            : await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
    const bot = interaction.guild.members.me;
    if (!actor) {
        return { ok: false as const, reason: "Could not verify your guild permissions." };
    }
    if (!bot) {
        return { ok: false as const, reason: "Could not verify the bot's guild permissions." };
    }

    const permission = ACTION_PERMISSION[action];
    if (!actor.permissions.has(permission)) {
        return {
            ok: false as const,
            reason: `You need the **${ACTION_LABEL[action]}** permission to use this command.`,
        };
    }
    if (action !== "warn" && !bot.permissions.has(permission)) {
        return {
            ok: false as const,
            reason: `I need the **${ACTION_LABEL[action]}** permission to perform this action.`,
        };
    }

    if (requireTarget && !target) {
        return { ok: false as const, reason: "That user is not currently in this guild." };
    }
    if (!target) {
        return { ok: true as const, actor, bot };
    }
    if (actor.id === target.id) {
        return { ok: false as const, reason: "You cannot moderate yourself." };
    }
    if (target.id === interaction.guild.ownerId) {
        return { ok: false as const, reason: "The guild owner cannot be moderated." };
    }
    if (
        actor.id !== interaction.guild.ownerId &&
        actor.roles.highest.comparePositionTo(target.roles.highest) <= 0
    ) {
        return {
            ok: false as const,
            reason: "Your highest role must be above the target's highest role.",
        };
    }
    if (
        action !== "warn" &&
        bot.roles.highest.comparePositionTo(target.roles.highest) <= 0
    ) {
        return {
            ok: false as const,
            reason: "My highest role must be above the target's highest role.",
        };
    }

    const compatible =
        action === "kick"
            ? target.kickable
            : action === "mute" || action === "unmute"
              ? target.moderatable
              : action === "ban" || action === "softban"
                ? target.bannable
                : true;
    if (!compatible) {
        return {
            ok: false as const,
            reason: `Discord will not allow me to ${action} this member. Check my role position and permissions.`,
        };
    }

    return { ok: true as const, actor, bot };
};

export const formatModerationError = (error: unknown) => {
    if (error instanceof DiscordAPIError) {
        return `Discord rejected the action (${error.code}): ${error.message}`;
    }
    if (error instanceof Error && error.message) return error.message;
    return "An unexpected error occurred while applying the moderation action.";
};

export const isDiscordUnknownMemberError = (error: unknown) =>
    error instanceof DiscordAPIError && error.code === 10007;

export const recordModerationAudit = async (options: {
    guildId: string;
    actorId: string;
    action: string;
    targetId?: string | null;
    status: "success" | "failure" | "partial";
    infractionId?: string | null;
    reason?: string | null;
    details?: Record<string, unknown>;
}) => {
    try {
        await Prisma.staffAuditLog.create({
            data: {
                guildId: options.guildId,
                actorId: options.actorId,
                action: `moderation.${options.action}.${options.status}`,
                targetId: options.targetId ?? null,
                metadata: JSON.stringify({
                    infractionId: options.infractionId ?? null,
                    reason: options.reason ?? null,
                    ...(options.details ?? {}),
                }),
            },
        });
        return true;
    } catch (error) {
        console.error("Failed to persist moderation audit trail:", error);
        return false;
    }
};

export const sendModerationModlog = async (
    payload: Parameters<typeof SendModlog>[0],
    guildId: string | null
) => {
    const message = await SendModlog(payload, guildId);
    return message
        ? { delivered: true as const }
        : {
              delivered: false as const,
              warning:
                  "The moderation action succeeded, but the moderation log could not be delivered. Check the moderation log channel configuration and bot permissions.",
          };
};
