import { Prisma } from "@/utils/prisma";
import { writeStaffAudit } from "@/services/StaffOSService/audit";
import { container } from "@sapphire/framework";
import { SendModlog } from "@/services/InfractionService/Infractions/Manager";
import { ClearScheduledUnban } from "@/services/InfractionService/Bans/Manager";
import { ClearScheduledMute } from "@/services/InfractionService/Mutes/Manager";
import { recordModerationAudit } from "@/utils/moderation/commandSafety";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartmentRank,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { DiscordAPIError, EmbedBuilder } from "discord.js";

/**
 * Appeal review is limited to senior-and-above moderators (administration seniors
 * and superusers included). Ranks: department_leader > team_leader > management >
 * senior > base > trial, so "senior" as the minimum admits the top four.
 */
export const canReviewAppeals = async (userId: string): Promise<boolean> => {
    if (canManageVinDevsStaff(userId)) return true;
    const access = await resolveStaffAccessSnapshot(userId);
    return (
        hasDepartmentRank(access, "moderation", "senior") ||
        hasDepartmentRank(access, "administration", "senior")
    );
};

export const APPEAL_ACTION_TYPES = ["moderation", "scam", "security"] as const;
export type AppealActionType = (typeof APPEAL_ACTION_TYPES)[number];

export const APPEAL_STATUSES = [
    "PENDING",
    "UNDER_REVIEW",
    "ACCEPTED",
    "REJECTED",
    "CLOSED",
] as const;
export type AppealStatus = (typeof APPEAL_STATUSES)[number];

const TYPE_ALIASES: Record<string, AppealActionType> = {
    moderation: "moderation",
    mod: "moderation",
    infraction: "moderation",
    ban: "moderation",
    mute: "moderation",
    warn: "moderation",
    kick: "moderation",
    softban: "moderation",
    scam: "scam",
    scamlog: "scam",
    banlog: "scam",
    fraud: "scam",
    security: "security",
    vinsec: "security",
    globalban: "security",
    global_ban: "security",
};

const normalizeText = (value: unknown, max = 1200) => {
    if (typeof value !== "string") return "";
    const trimmed = value.replace(/\s+/g, " ").trim();
    return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
};

export const normalizeAppealActionType = (
    value: unknown
): AppealActionType | null => {
    const key = normalizeText(value, 80)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
    return TYPE_ALIASES[key] ?? null;
};

export const normalizeAppealStatus = (value: unknown): AppealStatus | null => {
    const status = normalizeText(value, 80)
        .toUpperCase()
        .replace(/[\s-]+/g, "_");
    return APPEAL_STATUSES.includes(status as AppealStatus)
        ? (status as AppealStatus)
        : null;
};

export type CreateAppealInput = {
    actionType: AppealActionType;
    actionSubtype?: string | null;
    referenceId?: string | null;
    targetId?: string | null;
    guildId?: string | null;
    submittedById?: string | null;
    contact?: string | null;
    message: string;
    metadata?: Record<string, unknown> | null;
};

export const resolveAppealReference = async (input: {
    actionType: AppealActionType;
    referenceId?: string | null;
    targetId?: string | null;
}) => {
    const referenceId = normalizeText(input.referenceId, 120);
    const targetId = normalizeText(input.targetId, 80);

    if (input.actionType === "moderation" && referenceId) {
        const infraction = await Prisma.userInfraction
            .findUnique({ where: { infractionId: referenceId } })
            .catch(() => null);
        if (infraction) {
            return {
                found: true,
                actionSubtype: infraction.infractionType,
                referenceId: infraction.infractionId,
                targetId: infraction.infractionRecipientId,
                guildId: null,
                summary: infraction.infractionReason ?? null,
            };
        }
    }

    if (input.actionType === "scam" && referenceId) {
        const banlog = await Prisma.banlogEntry
            .findUnique({ where: { id: referenceId } })
            .catch(() => null);
        if (banlog) {
            return {
                found: true,
                actionSubtype: "banlog",
                referenceId: banlog.id,
                targetId: banlog.targetId,
                guildId: banlog.guildId ?? null,
                summary: banlog.reason,
            };
        }

        const scamFlag = await Prisma.scamFlag
            .findUnique({ where: { id: referenceId } })
            .catch(() => null);
        if (scamFlag) {
            return {
                found: true,
                actionSubtype: "scam_flag",
                referenceId: scamFlag.id,
                targetId: scamFlag.discordId,
                guildId: scamFlag.guildId,
                summary: scamFlag.notes ?? null,
            };
        }
    }

    return {
        found: false,
        actionSubtype: null,
        referenceId: referenceId || null,
        targetId: targetId || null,
        guildId: null,
        summary: null,
    };
};

export const createAppeal = async (input: CreateAppealInput) => {
    const message = normalizeText(input.message, 2400);
    if (!message) {
        throw new Error("Appeal message is required.");
    }

    const reference = await resolveAppealReference({
        actionType: input.actionType,
        referenceId: input.referenceId,
        targetId: input.targetId,
    });

    const referenceId =
        reference.referenceId ?? (normalizeText(input.referenceId, 120) || null);
    const targetId =
        reference.targetId ?? (normalizeText(input.targetId, 80) || null);

    const appeal = await Prisma.moderationAppeal.create({
        data: {
            actionType: input.actionType,
            actionSubtype:
                normalizeText(input.actionSubtype, 80) ||
                reference.actionSubtype ||
                null,
            referenceId,
            targetId,
            guildId: input.guildId ?? reference.guildId ?? null,
            submittedById: input.submittedById ?? null,
            contact: normalizeText(input.contact, 240) || null,
            message,
            metadata: {
                ...(input.metadata ?? {}),
                referenceFound: reference.found,
                referenceSummary: reference.summary,
            },
        },
    });

    // Notify the staff-server appeals channel so senior+ reviewers see it come in.
    await postAppealNotification(appeal).catch((error) =>
        console.error("Failed to post appeal notification:", error)
    );

    return appeal;
};

type CreatedAppeal = Awaited<
    ReturnType<typeof Prisma.moderationAppeal.create>
>;

const postAppealNotification = async (appeal: CreatedAppeal) => {
    const embed = new EmbedBuilder()
        .setTitle("New appeal submitted")
        .setColor(0xf5a623)
        .addFields(
            {
                name: "Type",
                value: `${appeal.actionType}${
                    appeal.actionSubtype ? ` / ${appeal.actionSubtype}` : ""
                }`,
                inline: true,
            },
            { name: "Status", value: appeal.status, inline: true },
            ...(appeal.referenceId
                ? [
                      {
                          name: "Reference",
                          value: appeal.referenceId,
                          inline: true,
                      },
                  ]
                : []),
            ...(appeal.targetId
                ? [
                      {
                          name: "Target",
                          value: `<@${appeal.targetId}> (${appeal.targetId})`,
                          inline: false,
                      },
                  ]
                : []),
            ...(appeal.submittedById
                ? [
                      {
                          name: "Submitted by",
                          value: `<@${appeal.submittedById}> (${appeal.submittedById})`,
                          inline: false,
                      },
                  ]
                : []),
            ...(appeal.contact
                ? [
                      {
                          name: "Contact",
                          value: appeal.contact.slice(0, 300),
                          inline: false,
                      },
                  ]
                : []),
            {
                name: "Message",
                value: appeal.message.slice(0, 1000),
                inline: false,
            }
        )
        .setFooter({
            text: `Appeal ${appeal.id} - review in the staff site → Appeal Queue`,
        });

    await sendStaffLog(
        "appeals",
        { embeds: [embed] },
        { sourceGuildId: appeal.guildId ?? null }
    );
};

export const listAppeals = (options?: {
    status?: AppealStatus | null;
    actionType?: AppealActionType | null;
    guildId?: string | null;
    limit?: number;
}) =>
    Prisma.moderationAppeal.findMany({
        where: {
            ...(options?.status ? { status: options.status } : {}),
            ...(options?.actionType ? { actionType: options.actionType } : {}),
            ...(options?.guildId ? { guildId: options.guildId } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: Math.min(Math.max(options?.limit ?? 100, 1), 300),
    });

const reverseAcceptedModerationAppeal = async (options: {
    referenceId: string;
    reviewerId: string;
    decisionNote?: string | null;
}) => {
    const infraction = await Prisma.userInfraction.findUnique({
        where: { infractionId: options.referenceId },
    });
    if (!infraction) {
        throw new Error("The referenced moderation infraction no longer exists.");
    }

    const failures: string[] = [];
    if (infraction.infractionType === "BAN") {
        for (const guild of container.client.guilds.cache.values()) {
            const banned = await guild.bans
                .fetch(infraction.infractionRecipientId)
                .catch((error) => {
                    if (error instanceof DiscordAPIError && error.code === 10026) {
                        return null;
                    }
                    failures.push(`${guild.id} ban lookup: ${String(error)}`);
                    return null;
                });
            if (!banned) continue;
            await guild.bans
                .remove(
                    infraction.infractionRecipientId,
                    `Appeal accepted by ${options.reviewerId}`
                )
                .catch((error) => failures.push(`${guild.id}: ${String(error)}`));
        }
    } else if (infraction.infractionType === "MUTE") {
        for (const guild of container.client.guilds.cache.values()) {
            const member = await guild.members
                .fetch(infraction.infractionRecipientId)
                .catch((error) => {
                    if (error instanceof DiscordAPIError && error.code === 10007) {
                        return null;
                    }
                    failures.push(`${guild.id} member lookup: ${String(error)}`);
                    return null;
                });
            if (!member?.isCommunicationDisabled()) continue;
            await member
                .timeout(null, `Appeal accepted by ${options.reviewerId}`)
                .catch((error) => failures.push(`${guild.id}: ${String(error)}`));
        }
    }

    if (failures.length) {
        await recordModerationAudit({
            guildId: "global",
            actorId: options.reviewerId,
            action: "appeal_accept",
            targetId: infraction.infractionRecipientId,
            status: "partial",
            infractionId: infraction.infractionId,
            reason: options.decisionNote,
            details: { failures },
        });
        throw new Error(
            `The appeal action could not be fully reversed in Discord: ${failures.join("; ")}`
        );
    }

    await Prisma.$transaction([
        Prisma.userInfraction.update({
            where: { infractionId: infraction.infractionId },
            data: {
                infractionReversed: true,
                infractionReversalReason:
                    normalizeText(options.decisionNote, 1200) ||
                    `Appeal accepted by ${options.reviewerId}`,
            },
        }),
        Prisma.activeBan.deleteMany({ where: { infractionId: infraction.infractionId } }),
        Prisma.activeMute.deleteMany({ where: { infractionId: infraction.infractionId } }),
    ]);

    // Cancel any pending auto-unban/unmute timers so they do not fire later
    // against the now-deleted active records.
    ClearScheduledUnban(infraction.infractionId);
    ClearScheduledMute(infraction.infractionId);

    const modlog = await SendModlog(infraction.infractionId, null);
    await recordModerationAudit({
        guildId: "global",
        actorId: options.reviewerId,
        action: "appeal_accept",
        targetId: infraction.infractionRecipientId,
        status: modlog ? "success" : "partial",
        infractionId: infraction.infractionId,
        reason: options.decisionNote,
        details: { modlogDelivered: Boolean(modlog) },
    });
    return {
        reversedInfractionId: infraction.infractionId,
        modlogDelivered: Boolean(modlog),
    };
};

export const reviewAppeal = async (input: {
    appealId: string;
    reviewerId: string;
    status: AppealStatus;
    note?: string | null;
}) => {
    const appeal = await Prisma.moderationAppeal.findUnique({
        where: { id: input.appealId },
    });
    if (!appeal) return null;
    if (
        ["ACCEPTED", "REJECTED", "CLOSED"].includes(appeal.status) &&
        appeal.status !== input.status
    ) {
        throw new Error(`Appeal is already finalized as ${appeal.status}.`);
    }
    let actionResult: {
        reversedInfractionId: string;
        modlogDelivered: boolean;
    } | null = null;
    if (
        input.status === "ACCEPTED" &&
        appeal.actionType === "moderation" &&
        appeal.referenceId
    ) {
        actionResult = await reverseAcceptedModerationAppeal({
            referenceId: appeal.referenceId,
            reviewerId: input.reviewerId,
            decisionNote: input.note,
        });
    }

    const updated = await Prisma.moderationAppeal.update({
        where: { id: input.appealId },
        data: {
            status: input.status,
            decisionNote: normalizeText(input.note, 1200) || null,
            reviewedById: input.reviewerId,
            reviewedAt: new Date(),
        },
    });

    await writeStaffAudit({
        guildId: appeal.guildId ?? "global",
        actorId: input.reviewerId,
        action: `appeal.${input.status.toLowerCase()}`,
        targetId: appeal.targetId ?? appeal.submittedById ?? null,
        metadata: {
            appealId: appeal.id,
            actionType: appeal.actionType,
            referenceId: appeal.referenceId,
        },
    });

    return {
        ...updated,
        actionResult,
        warning:
            actionResult && !actionResult.modlogDelivered
                ? "The moderation action was reversed, but the moderation log could not be delivered."
                : null,
    };
};
