import Colours from "@utils/Colours";
import { Prisma } from "@utils/prisma";
import { container } from "@sapphire/framework";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    EmbedBuilder,
    PermissionFlagsBits,
    type Guild,
    type GuildBasedChannel,
    type TextChannel,
} from "discord.js";
import { getAllGuilds, getGuildById } from "@/services/GuildService";
import Configuration from "@/Configuration";
import {
    buildEventEmbed,
    buildGiveawayEmbed,
    buildPromotionComponents,
} from "@/utils/embeds/PromotionEmbed";
import { isSuperuser } from "@/services/ExperienceService";
import {
    buildStandardDmEmbed,
    sendUserDirectMessage,
} from "@/services/MessagingService";
import { isPremiumActive } from "@/services/PremiumService";
import type {
    Giveaway,
    PromotionEvent,
    PromotionScope,
    PromotionStatus,
} from "@/../generated/prisma";

export type { PromotionScope, PromotionStatus };

const PROMOTION_SWEEP_MS = 60 * 1000;
const DEFAULT_SUPERUSER_ID = Configuration.discordApp.superusers[0] ?? "";

export const EVENT_TYPE_PRESETS = [
    "Game Jam",
    "Gamenight",
    "Promotional",
] as const;
export const EVENT_TYPE_OTHER = "Other";

const ELIGIBLE_TYPES = new Set<ChannelType>([
    ChannelType.GuildText,
    ChannelType.GuildAnnouncement,
]);

const ALPHA_NUMERIC_REGEX = /^[a-z0-9][a-z0-9\s-]*$/i;

const normalizeText = (value: string) => value.trim().replace(/\s+/g, " ");

export const normalizeAlphaNumeric = (value: string) => {
    const cleaned = normalizeText(value);
    if (!ALPHA_NUMERIC_REGEX.test(cleaned)) return null;
    return cleaned;
};

export const parseDateInput = (raw?: string | null) => {
    if (!raw) return null;
    const match = normalizeText(raw).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!match) return null;
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    if (
        !Number.isFinite(day) ||
        !Number.isFinite(month) ||
        !Number.isFinite(year)
    ) {
        return null;
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const date = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
    ) {
        return null;
    }
    return date;
};

export const parseDurationInput = (raw?: string | null) => {
    if (!raw) return null;
    const match = normalizeText(raw).match(/^(\d+)\s*([smhdw])$/i);
    if (!match) return null;
    const amount = Number(match[1]);
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const unit = match[2].toLowerCase();
    const multipliers: Record<string, number> = {
        s: 1000,
        m: 60 * 1000,
        h: 60 * 60 * 1000,
        d: 24 * 60 * 60 * 1000,
        w: 7 * 24 * 60 * 60 * 1000,
    };
    return multipliers[unit] ? amount * multipliers[unit] : null;
};

export const resolveSchedule = (input: {
    startDate?: string | null;
    endDate?: string | null;
    duration?: string | null;
}) => {
    if (input.endDate && input.duration) {
        return { error: "Use either end date or duration, not both." };
    }
    const startAt = parseDateInput(input.startDate ?? null);
    if (input.startDate && !startAt) {
        return { error: "Start date must be in DD/MM/YYYY format." };
    }
    const endAt = parseDateInput(input.endDate ?? null);
    if (input.endDate && !endAt) {
        return { error: "End date must be in DD/MM/YYYY format." };
    }
    const durationMs = parseDurationInput(input.duration ?? null);
    if (input.duration && !durationMs) {
        return { error: "Duration must look like 3h, 2d, or 30m." };
    }
    const resolvedStart = startAt ?? new Date();
    const resolvedEnd =
        endAt ??
        (durationMs ? new Date(resolvedStart.getTime() + durationMs) : null);
    if (resolvedEnd && resolvedEnd <= resolvedStart) {
        return { error: "End time must be after the start time." };
    }
    return { startAt: resolvedStart, endAt: resolvedEnd };
};

const resolvePromotionStatus = (
    startAt: Date | null,
    endAt: Date | null,
    current: PromotionStatus,
    now = new Date(),
) => {
    if (current === "PENDING_REVIEW" || current === "CANCELLED") {
        return current;
    }
    if (endAt && endAt <= now) return "ENDED";
    if (startAt && startAt > now) return "SCHEDULED";
    return "ACTIVE";
};

const isSendableChannel = (
    channel: GuildBasedChannel | null,
): channel is TextChannel => {
    if (!channel) return false;
    return ELIGIBLE_TYPES.has(channel.type as ChannelType);
};

const canSendToChannel = (channel: GuildBasedChannel, guild: Guild) => {
    const botMember = guild.members.me;
    if (!botMember) return true;
    return channel
        .permissionsFor(botMember)
        ?.has(PermissionFlagsBits.SendMessages);
};

const resolveNotificationChannel = async (
    guild: Guild,
    preferredChannelId?: string | null,
    options?: { enforcePreference?: boolean },
) => {
    const enforcePreference = options?.enforcePreference === true;
    const tryChannel = async (channelId?: string | null) => {
        if (!channelId) return null;
        const channel =
            guild.channels.cache.get(channelId) ??
            (await guild.channels.fetch(channelId).catch(() => null));
        if (!channel || !isSendableChannel(channel)) return null;
        if (!canSendToChannel(channel, guild)) return null;
        return channel;
    };

    const preferred = await tryChannel(preferredChannelId);
    if (preferred) return preferred;
    if (preferredChannelId && enforcePreference) return null;
    const systemChannel = await tryChannel(guild.systemChannelId ?? null);
    if (systemChannel) return systemChannel;
    const updatesChannel = await tryChannel(
        guild.publicUpdatesChannelId ?? null,
    );
    if (updatesChannel) return updatesChannel;

    const channels = await guild.channels.fetch();
    const candidates = Array.from(channels.values())
        .filter(isSendableChannel)
        .filter((channel) => canSendToChannel(channel, guild))
        .sort(
            (a, b) =>
                (a.rawPosition ?? 0) - (b.rawPosition ?? 0) ||
                a.id.localeCompare(b.id),
        );
    return candidates[0] ?? null;
};

const buildActivitiesChannelMap = async () => {
    const guilds = await getAllGuilds();
    const map = new Map<string, string | null>();
    for (const guild of guilds) {
        map.set(
            guild.id,
            guild.channelDirectory?.activitiesAnnouncements ?? null,
        );
    }
    return map;
};

const resolveTargetGuildIds = async (
    scope: PromotionScope,
    hostGuildId: string,
    minMembers?: number | null,
) => {
    const client = container.client;
    const guilds = await getAllGuilds();
    const candidateIds =
        scope === "LOCAL" ? [hostGuildId] : guilds.map((guild) => guild.id);
    const targets: string[] = [];

    for (const id of candidateIds) {
        try {
            const guild =
                client.guilds.cache.get(id) ?? (await client.guilds.fetch(id));
            if (!guild) continue;
            if (scope === "LIMITED" && minMembers) {
                const count = guild.memberCount ?? 0;
                if (count < minMembers) continue;
            }
            targets.push(id);
        } catch {
            continue;
        }
    }

    return Array.from(new Set(targets));
};

const resolveHostGuildName = async (hostGuildId: string) => {
    const client = container.client;
    try {
        const guild =
            client.guilds.cache.get(hostGuildId) ??
            (await client.guilds.fetch(hostGuildId));
        return guild?.name ?? null;
    } catch {
        return null;
    }
};

const pickWeightedWinnerIds = (
    userIds: string[],
    entriesPerUser: Map<string, number>,
    winnersCount: number,
) => {
    const available = new Map<string, number>();
    for (const userId of userIds) {
        available.set(userId, Math.max(1, entriesPerUser.get(userId) ?? 1));
    }

    const winners: string[] = [];
    while (available.size > 0 && winners.length < winnersCount) {
        const totalWeight = Array.from(available.values()).reduce(
            (sum, weight) => sum + weight,
            0,
        );
        let roll = Math.random() * totalWeight;
        let selectedUserId: string | null = null;

        for (const [userId, weight] of available.entries()) {
            roll -= weight;
            if (roll <= 0) {
                selectedUserId = userId;
                break;
            }
        }

        const winnerId =
            selectedUserId ?? available.keys().next().value ?? null;
        if (!winnerId) break;
        winners.push(winnerId);
        available.delete(winnerId);
    }

    return winners;
};

const resolveGiveawayResultChannels = async (giveaway: Giveaway) => {
    const client = container.client;
    const channelMap = await buildActivitiesChannelMap();
    const targetGuildIds =
        giveaway.targetGuildIds.length > 0
            ? giveaway.targetGuildIds
            : await resolveTargetGuildIds(
                  giveaway.scope,
                  giveaway.hostGuildId,
                  giveaway.minMembers ?? null,
              );

    const channels: TextChannel[] = [];
    const seenChannels = new Set<string>();

    for (const guildId of targetGuildIds) {
        try {
            const guild =
                client.guilds.cache.get(guildId) ??
                (await client.guilds.fetch(guildId));
            if (!guild) continue;
            const configuredChannelId = channelMap.get(guildId) ?? null;
            const preferredChannelId =
                configuredChannelId ??
                (guildId === giveaway.hostGuildId
                    ? giveaway.hostChannelId
                    : null);
            if (!preferredChannelId) continue;
            const channel = await resolveNotificationChannel(
                guild,
                preferredChannelId,
                {
                    enforcePreference: Boolean(configuredChannelId),
                },
            );
            if (!channel || seenChannels.has(channel.id)) continue;
            channels.push(channel);
            seenChannels.add(channel.id);
        } catch (error) {
            console.error("Failed to resolve giveaway result channel:", error);
        }
    }

    return channels;
};

const announceGiveawayWinners = async (giveaway: Giveaway) => {
    const enrollments = await Prisma.giveawayEnrollment.findMany({
        where: { giveawayId: giveaway.id },
        select: { userId: true },
    });
    const uniqueUserIds = Array.from(
        new Set(
            enrollments
                .map((entry) => entry.userId)
                .filter((value): value is string => Boolean(value)),
        ),
    );

    const profiles = uniqueUserIds.length
        ? await Prisma.userProfile.findMany({
              where: {
                  discordId: {
                      in: uniqueUserIds,
                  },
              },
              select: {
                  discordId: true,
                  premiumAccess: true,
                  premiumExpiresAt: true,
              },
          })
        : [];

    const entriesPerUser = new Map<string, number>();
    uniqueUserIds.forEach((userId) => entriesPerUser.set(userId, 1));
    for (const profile of profiles) {
        entriesPerUser.set(
            profile.discordId,
            isPremiumActive(profile)
                ? Math.max(1, giveaway.entriesPerPremium)
                : 1,
        );
    }

    const winnerIds = pickWeightedWinnerIds(
        uniqueUserIds,
        entriesPerUser,
        giveaway.winnersCount,
    );
    const winnerMentions = winnerIds.map((userId) => `<@${userId}>`);

    const resultEmbed = new EmbedBuilder()
        .setTitle(`Giveaway ended: ${giveaway.title}`)
        .setColor(winnerIds.length ? Colours.Brand.Gold : Colours.Brand.Slate)
        .addFields(
            {
                name: "Prize",
                value: giveaway.prize,
                inline: false,
            },
            {
                name: "Entries",
                value: String(uniqueUserIds.length),
                inline: true,
            },
            {
                name: "Winners",
                value: winnerMentions.length
                    ? winnerMentions.join("\n")
                    : "No valid entrants",
                inline: true,
            },
        )
        .setTimestamp(new Date());

    if (winnerIds.length && giveaway.splitWinners) {
        resultEmbed.setDescription(
            "Prize is split among all selected winners.",
        );
    }

    if (winnerIds.length) {
        await Promise.allSettled(
            winnerIds.map((winnerId) =>
                sendUserDirectMessage({
                    userId: winnerId,
                    embed: buildStandardDmEmbed({
                        title: `You won: ${giveaway.title}`,
                        lines: [
                            `Prize: ${giveaway.prize}`,
                            giveaway.splitWinners
                                ? "This prize is shared across all selected winners."
                                : "You were selected as a winner.",
                            "Check the activity announcement channel for details.",
                        ],
                    }),
                }),
            ),
        );
    }

    const channels = await resolveGiveawayResultChannels(giveaway);
    await Promise.allSettled(
        channels.map((channel) =>
            channel.send({
                content: winnerMentions.length
                    ? `Congratulations ${winnerMentions.join(", ")}`
                    : "This giveaway ended with no valid entrants.",
                embeds: [resultEmbed],
            }),
        ),
    );
};

export const createGiveaway = async (input: {
    title: string;
    prize: string;
    winnersCount: number;
    splitWinners: boolean;
    entriesPerPremium: number;
    startAt: Date;
    endAt: Date | null;
    scope: PromotionScope;
    minMembers?: number | null;
    hostGuildId: string;
    hostChannelId?: string | null;
    createdBy: string;
    thumbnailUrl?: string | null;
}) => {
    const status = resolvePromotionStatus(
        input.startAt,
        input.endAt,
        "SCHEDULED",
    );
    const targetGuildIds = await resolveTargetGuildIds(
        input.scope,
        input.hostGuildId,
        input.minMembers ?? null,
    );

    const giveaway = await Prisma.giveaway.create({
        data: {
            title: input.title,
            prize: input.prize,
            winnersCount: input.winnersCount,
            splitWinners: input.splitWinners,
            entriesPerPremium: input.entriesPerPremium,
            startAt: input.startAt,
            endAt: input.endAt,
            scope: input.scope,
            minMembers: input.minMembers ?? null,
            hostGuildId: input.hostGuildId,
            hostChannelId: input.hostChannelId ?? null,
            createdBy: input.createdBy,
            status,
            targetGuildIds,
            thumbnailUrl: input.thumbnailUrl ?? null,
        },
    });

    if (status === "ACTIVE") {
        await dispatchGiveawayNotifications(giveaway);
    }

    return giveaway;
};

export const createPromotionEvent = async (input: {
    title: string;
    eventType: string;
    prize?: string | null;
    winnersCount?: number | null;
    splitWinners: boolean;
    startAt: Date;
    endAt: Date | null;
    scope: PromotionScope;
    minMembers?: number | null;
    hostGuildId: string;
    hostChannelId?: string | null;
    createdBy: string;
    requiresApproval: boolean;
    thumbnailUrl?: string | null;
}) => {
    const baseStatus: PromotionStatus = input.requiresApproval
        ? "PENDING_REVIEW"
        : "SCHEDULED";
    const status = resolvePromotionStatus(
        input.startAt,
        input.endAt,
        baseStatus,
    );
    const targetGuildIds = await resolveTargetGuildIds(
        input.scope,
        input.hostGuildId,
        input.minMembers ?? null,
    );

    const eventRecord = await Prisma.promotionEvent.create({
        data: {
            title: input.title,
            eventType: input.eventType,
            prize: input.prize ?? null,
            winnersCount: input.winnersCount ?? null,
            splitWinners: input.splitWinners,
            startAt: input.startAt,
            endAt: input.endAt,
            scope: input.scope,
            minMembers: input.minMembers ?? null,
            hostGuildId: input.hostGuildId,
            hostChannelId: input.hostChannelId ?? null,
            createdBy: input.createdBy,
            status,
            targetGuildIds,
            thumbnailUrl: input.thumbnailUrl ?? null,
        },
    });

    if (input.requiresApproval) {
        await notifyEventApproval(eventRecord);
        return eventRecord;
    }

    if (status === "ACTIVE") {
        await dispatchEventNotifications(eventRecord);
    }

    return eventRecord;
};

const dispatchGiveawayNotifications = async (giveaway: Giveaway) => {
    const client = container.client;
    const hostName = await resolveHostGuildName(giveaway.hostGuildId);
    const channelMap = await buildActivitiesChannelMap();
    const targetGuildIds =
        giveaway.targetGuildIds.length > 0
            ? giveaway.targetGuildIds
            : await resolveTargetGuildIds(
                  giveaway.scope,
                  giveaway.hostGuildId,
                  giveaway.minMembers ?? null,
              );

    const notifiedGuildIds = new Set(giveaway.notifiedGuildIds ?? []);
    const components = buildPromotionComponents("giveaway", giveaway.id);

    for (const guildId of targetGuildIds) {
        if (notifiedGuildIds.has(guildId)) continue;
        try {
            const guild =
                client.guilds.cache.get(guildId) ??
                (await client.guilds.fetch(guildId));
            if (!guild) continue;
            const configuredChannelId = channelMap.get(guildId) ?? null;
            const preferredChannelId =
                configuredChannelId ??
                (guildId === giveaway.hostGuildId
                    ? giveaway.hostChannelId
                    : null);
            if (!preferredChannelId) continue;
            const channel = await resolveNotificationChannel(
                guild,
                preferredChannelId,
                {
                    enforcePreference: Boolean(configuredChannelId),
                },
            );
            if (!channel) continue;
            const embed = buildGiveawayEmbed({
                title: giveaway.title,
                prize: giveaway.prize,
                winnersCount: giveaway.winnersCount,
                splitWinners: giveaway.splitWinners,
                entriesPerPremium: giveaway.entriesPerPremium,
                startAt: giveaway.startAt,
                endAt: giveaway.endAt,
                hostGuildName: hostName,
                thumbnailUrl: giveaway.thumbnailUrl,
            });
            await channel.send({
                embeds: [embed],
                components,
            });
            notifiedGuildIds.add(guildId);
        } catch (error) {
            console.error("Failed to send giveaway notification:", error);
        }
    }

    if (notifiedGuildIds.size !== (giveaway.notifiedGuildIds ?? []).length) {
        await Prisma.giveaway.update({
            where: { id: giveaway.id },
            data: {
                notifiedGuildIds: Array.from(notifiedGuildIds),
                notifiedAt: new Date(),
            },
        });
    }
};

const dispatchEventNotifications = async (eventRecord: PromotionEvent) => {
    const client = container.client;
    const hostName = await resolveHostGuildName(eventRecord.hostGuildId);
    const channelMap = await buildActivitiesChannelMap();
    const targetGuildIds =
        eventRecord.targetGuildIds.length > 0
            ? eventRecord.targetGuildIds
            : await resolveTargetGuildIds(
                  eventRecord.scope,
                  eventRecord.hostGuildId,
                  eventRecord.minMembers ?? null,
              );

    const notifiedGuildIds = new Set(eventRecord.notifiedGuildIds ?? []);
    const components = buildPromotionComponents("event", eventRecord.id);

    for (const guildId of targetGuildIds) {
        if (notifiedGuildIds.has(guildId)) continue;
        try {
            const guild =
                client.guilds.cache.get(guildId) ??
                (await client.guilds.fetch(guildId));
            if (!guild) continue;
            const configuredChannelId = channelMap.get(guildId) ?? null;
            const preferredChannelId =
                configuredChannelId ??
                (guildId === eventRecord.hostGuildId
                    ? eventRecord.hostChannelId
                    : null);
            if (!preferredChannelId) continue;
            const channel = await resolveNotificationChannel(
                guild,
                preferredChannelId,
                {
                    enforcePreference: Boolean(configuredChannelId),
                },
            );
            if (!channel) continue;
            const embed = buildEventEmbed({
                title: eventRecord.title,
                eventType: eventRecord.eventType,
                prize: eventRecord.prize,
                winnersCount: eventRecord.winnersCount,
                splitWinners: eventRecord.splitWinners,
                startAt: eventRecord.startAt,
                endAt: eventRecord.endAt,
                hostGuildName: hostName,
                thumbnailUrl: eventRecord.thumbnailUrl,
            });
            await channel.send({
                embeds: [embed],
                components,
            });
            notifiedGuildIds.add(guildId);
        } catch (error) {
            console.error("Failed to send event notification:", error);
        }
    }

    if (notifiedGuildIds.size !== (eventRecord.notifiedGuildIds ?? []).length) {
        await Prisma.promotionEvent.update({
            where: { id: eventRecord.id },
            data: {
                notifiedGuildIds: Array.from(notifiedGuildIds),
                notifiedAt: new Date(),
            },
        });
    }
};

const notifyEventApproval = async (eventRecord: PromotionEvent) => {
    const client = container.client;
    const hostName = await resolveHostGuildName(eventRecord.hostGuildId);
    const embed = buildEventEmbed({
        title: eventRecord.title,
        eventType: eventRecord.eventType,
        prize: eventRecord.prize,
        winnersCount: eventRecord.winnersCount,
        splitWinners: eventRecord.splitWinners,
        startAt: eventRecord.startAt,
        endAt: eventRecord.endAt,
        hostGuildName: hostName,
        thumbnailUrl: eventRecord.thumbnailUrl,
    }).setTitle(`Approval needed: ${eventRecord.title}`);

    const components = [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(`PROMOTION_EVENT_APPROVE_${eventRecord.id}`)
                .setLabel("Approve Event")
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId(`PROMOTION_EVENT_REJECT_${eventRecord.id}`)
                .setLabel("Reject Event")
                .setStyle(ButtonStyle.Danger),
        ),
    ];

    const guildRecord = await getGuildById(eventRecord.hostGuildId);
    const staffChannelId = guildRecord?.staffChannelId ?? null;

    const sendToChannel = async (channelId: string) => {
        const channel =
            client.channels.cache.get(channelId) ??
            (await client.channels.fetch(channelId).catch(() => null));
        if (
            !channel ||
            !channel.isTextBased() ||
            !("send" in channel) ||
            typeof channel.send !== "function"
        ) {
            return false;
        }
        await channel.send({
            embeds: [embed],
            components,
        });
        return true;
    };

    if (staffChannelId) {
        try {
            if (await sendToChannel(staffChannelId)) return;
        } catch (error) {
            console.error(
                "Failed to send event approval to staff channel:",
                error,
            );
        }
    }

    const fallbackId =
        Configuration.discordApp.superusers[0] ?? DEFAULT_SUPERUSER_ID;
    try {
        const user =
            client.users.cache.get(fallbackId) ??
            (await client.users.fetch(fallbackId));
        if (user) {
            await user.send({ embeds: [embed], components });
        }
    } catch (error) {
        console.error("Failed to DM event approval request:", error);
    }
};

const sweepGiveaways = async () => {
    const now = new Date();
    const giveaways = await Prisma.giveaway.findMany({
        where: { status: { in: ["SCHEDULED", "ACTIVE"] } },
    });
    for (const giveaway of giveaways) {
        const nextStatus = resolvePromotionStatus(
            giveaway.startAt ?? null,
            giveaway.endAt ?? null,
            giveaway.status as PromotionStatus,
            now,
        );
        if (nextStatus !== giveaway.status) {
            const updatedGiveaway = await Prisma.giveaway.update({
                where: { id: giveaway.id },
                data: { status: nextStatus },
            });
            if (nextStatus === "ENDED") {
                await announceGiveawayWinners(updatedGiveaway);
                continue;
            }
        }
        if (nextStatus === "ACTIVE") {
            await dispatchGiveawayNotifications(giveaway);
        }
    }
};

const sweepEvents = async () => {
    const now = new Date();
    const events = await Prisma.promotionEvent.findMany({
        where: { status: { in: ["SCHEDULED", "ACTIVE"] } },
    });
    for (const eventRecord of events) {
        const nextStatus = resolvePromotionStatus(
            eventRecord.startAt ?? null,
            eventRecord.endAt ?? null,
            eventRecord.status as PromotionStatus,
            now,
        );
        if (nextStatus !== eventRecord.status) {
            await Prisma.promotionEvent.update({
                where: { id: eventRecord.id },
                data: { status: nextStatus },
            });
        }
        if (nextStatus === "ACTIVE") {
            await dispatchEventNotifications(eventRecord);
        }
    }
};

let sweepTimer: NodeJS.Timeout | null = null;

export const startPromotionScheduler = () => {
    if (sweepTimer) return;
    const runSweep = async () => {
        try {
            await Promise.all([sweepGiveaways(), sweepEvents()]);
        } catch (error) {
            console.error("Promotion sweep failed:", error);
        }
    };
    runSweep();
    sweepTimer = setInterval(runSweep, PROMOTION_SWEEP_MS);
};

export const handlePromotionEventDecision = async (
    eventId: string,
    decision: "approve" | "reject",
    actorId: string,
) => {
    if (!isSuperuser(actorId)) {
        throw new Error("Only the superuser can approve events.");
    }
    const eventRecord = await Prisma.promotionEvent.findUnique({
        where: { id: eventId },
    });
    if (!eventRecord) {
        throw new Error("Event not found.");
    }

    if (decision === "reject") {
        await Prisma.promotionEvent.update({
            where: { id: eventId },
            data: { status: "CANCELLED" },
        });
        return { status: "CANCELLED" as PromotionStatus };
    }

    const resolvedStatus = resolvePromotionStatus(
        eventRecord.startAt ?? new Date(),
        eventRecord.endAt ?? null,
        "SCHEDULED",
    );

    const updated = await Prisma.promotionEvent.update({
        where: { id: eventId },
        data: { status: resolvedStatus },
    });

    if (resolvedStatus === "ACTIVE") {
        await dispatchEventNotifications(updated);
    }

    return { status: resolvedStatus };
};

export const fetchCurrentGiveaway = async () => {
    const now = new Date();
    const active = await Prisma.giveaway.findFirst({
        where: {
            status: "ACTIVE",
            OR: [{ endAt: null }, { endAt: { gt: now } }],
        },
        orderBy: { startAt: "desc" },
    });
    if (active) return { item: active, state: "active" as const };

    const upcoming = await Prisma.giveaway.findFirst({
        where: { status: "SCHEDULED", startAt: { gt: now } },
        orderBy: { startAt: "asc" },
    });
    if (upcoming) return { item: upcoming, state: "upcoming" as const };
    return null;
};

export const fetchCurrentEvent = async () => {
    const now = new Date();
    const active = await Prisma.promotionEvent.findFirst({
        where: {
            status: "ACTIVE",
            OR: [{ endAt: null }, { endAt: { gt: now } }],
        },
        orderBy: { startAt: "desc" },
    });
    if (active) return { item: active, state: "active" as const };

    const upcoming = await Prisma.promotionEvent.findFirst({
        where: { status: "SCHEDULED", startAt: { gt: now } },
        orderBy: { startAt: "asc" },
    });
    if (upcoming) return { item: upcoming, state: "upcoming" as const };
    return null;
};

const refreshGiveawayStatus = async (giveaway: Giveaway) => {
    const resolved = resolvePromotionStatus(
        giveaway.startAt ?? null,
        giveaway.endAt ?? null,
        giveaway.status,
    );
    if (resolved !== giveaway.status) {
        const updated = await Prisma.giveaway.update({
            where: { id: giveaway.id },
            data: { status: resolved },
        });
        return updated;
    }
    return giveaway;
};

const refreshEventStatus = async (eventRecord: PromotionEvent) => {
    const resolved = resolvePromotionStatus(
        eventRecord.startAt ?? null,
        eventRecord.endAt ?? null,
        eventRecord.status,
    );
    if (resolved !== eventRecord.status) {
        const updated = await Prisma.promotionEvent.update({
            where: { id: eventRecord.id },
            data: { status: resolved },
        });
        return updated;
    }
    return eventRecord;
};

export const enrollInGiveaway = async (input: {
    giveawayId: string;
    userId: string;
    guildId?: string | null;
}) => {
    const giveaway = await Prisma.giveaway.findUnique({
        where: { id: input.giveawayId },
    });
    if (!giveaway) {
        throw new Error("Giveaway not found.");
    }

    const refreshed = await refreshGiveawayStatus(giveaway);
    const totalEnrollments = async () =>
        Prisma.giveawayEnrollment.count({
            where: { giveawayId: refreshed.id },
        });

    if (refreshed.status === "CANCELLED" || refreshed.status === "ENDED") {
        return {
            status: "closed" as const,
            giveaway: refreshed,
            totalEnrollments: await totalEnrollments(),
        };
    }

    const existing = await Prisma.giveawayEnrollment.findFirst({
        where: { giveawayId: refreshed.id, userId: input.userId },
    });
    if (existing) {
        return {
            status: "already" as const,
            giveaway: refreshed,
            totalEnrollments: await totalEnrollments(),
        };
    }

    await Prisma.giveawayEnrollment.create({
        data: {
            giveawayId: refreshed.id,
            userId: input.userId,
            guildId: input.guildId ?? null,
        },
    });

    return {
        status: "enrolled" as const,
        giveaway: refreshed,
        totalEnrollments: await totalEnrollments(),
    };
};

export const enrollInEvent = async (input: {
    eventId: string;
    userId: string;
    guildId?: string | null;
}) => {
    const eventRecord = await Prisma.promotionEvent.findUnique({
        where: { id: input.eventId },
    });
    if (!eventRecord) {
        throw new Error("Event not found.");
    }

    const refreshed = await refreshEventStatus(eventRecord);
    const totalEnrollments = async () =>
        Prisma.promotionEventEnrollment.count({
            where: { eventId: refreshed.id },
        });

    if (refreshed.status === "CANCELLED" || refreshed.status === "ENDED") {
        return {
            status: "closed" as const,
            event: refreshed,
            totalEnrollments: await totalEnrollments(),
        };
    }

    const existing = await Prisma.promotionEventEnrollment.findFirst({
        where: { eventId: refreshed.id, userId: input.userId },
    });
    if (existing) {
        return {
            status: "already" as const,
            event: refreshed,
            totalEnrollments: await totalEnrollments(),
        };
    }

    await Prisma.promotionEventEnrollment.create({
        data: {
            eventId: refreshed.id,
            userId: input.userId,
            guildId: input.guildId ?? null,
        },
    });

    return {
        status: "enrolled" as const,
        event: refreshed,
        totalEnrollments: await totalEnrollments(),
    };
};
