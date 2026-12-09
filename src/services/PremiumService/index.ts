import Configuration from "@/Configuration";
import { Prisma } from "@utils/prisma";
import { container } from "@sapphire/framework";
import { fetchUserProfile } from "@/services/secondProfileService";
import { ChannelType, PermissionFlagsBits } from "discord.js";
import type { Role, VoiceChannel } from "discord.js";
import {
    getGuildPremiumVoiceConfig,
} from "@/services/GuildService";
import { isLocalTestPremiumUserId } from "@/services/AuthService/localTestProfiles";

type PremiumLike = {
    premiumAccess?: boolean | null;
    premiumTier?: string | null;
    premiumExpiresAt?: Date | string | null;
    premiumSubscribedAt?: Date | string | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

const toDate = (value: Date | string | null | undefined) => {
    if (!value) return null;
    const parsed = value instanceof Date ? value : new Date(value);
    return Number.isFinite(parsed.getTime()) ? parsed : null;
};

export const isPremiumActive = (profile: PremiumLike | null | undefined) => {
    if (!profile?.premiumAccess) return false;
    const expires = toDate(profile.premiumExpiresAt);
    if (!expires) return true;
    return expires.getTime() > Date.now();
};

export const resolvePremiumState = (profile: PremiumLike | null | undefined) => {
    const expiresAt = toDate(profile?.premiumExpiresAt);
    const active = isPremiumActive(profile);
    const tier = profile?.premiumTier || (profile?.premiumAccess ? "premium" : "free");
    return { active, expiresAt, tier };
};

export class PremiumAccessError extends Error {
    constructor(message = "Premium subscription required for this feature.") {
        super(message);
        this.name = "PremiumAccessError";
    }
}

const updatePremiumRole = async (userId: string, active: boolean) => {
    const roleId = Configuration.premium.roleId;
    const guildId = Configuration.discordApp.servers.main;
    if (!roleId || !guildId) return;
    try {
        const guild =
            container.client.guilds.cache.get(guildId) ??
            (await container.client.guilds.fetch(guildId));
        const member =
            guild.members.cache.get(userId) ?? (await guild.members.fetch(userId));
        if (!member) return;
        const hasRole = member.roles.cache.has(roleId);
        if (active && !hasRole) {
            await member.roles.add(roleId);
        } else if (!active && hasRole) {
            await member.roles.remove(roleId);
        }
    } catch (error) {
        console.error("Failed to sync premium role:", error);
    }
};

export const syncPremiumRole = updatePremiumRole;

export const grantPremium = async (
    userId: string,
    days: number = Configuration.premium.defaultTermDays ?? 30,
    tier = "premium"
) => {
    const duration = Math.max(1, Math.round(days));
    const currentProfile = await fetchUserProfile(userId);
    const currentExpires = toDate(currentProfile?.premiumExpiresAt);
    const baseTime =
        currentExpires && currentExpires.getTime() > Date.now()
            ? currentExpires.getTime()
            : Date.now();
    const expiresAt = new Date(baseTime + duration * DAY_MS);
    await Prisma.userProfile.upsert({
        where: { discordId: userId },
        create: {
            discordId: userId,
            premiumAccess: true,
            premiumTier: tier,
            premiumSubscribedAt: new Date(),
            premiumExpiresAt: expiresAt,
        },
        update: {
            premiumAccess: true,
            premiumTier: tier,
            premiumSubscribedAt: new Date(),
            premiumExpiresAt: expiresAt,
        },
    });
    await updatePremiumRole(userId, true);
    const updatedProfile = await fetchUserProfile(userId);
    return resolvePremiumState(updatedProfile);
};

export const revokePremium = async (userId: string) => {
    await Prisma.userProfile.update({
        where: { discordId: userId },
        data: {
            premiumAccess: false,
            premiumTier: "free",
            premiumExpiresAt: null,
        },
    });
    await updatePremiumRole(userId, false);
    const profile = await fetchUserProfile(userId);
    return resolvePremiumState(profile);
};

export const expirePremiumBenefits = async (now = new Date()) => {
    const expiredProfiles = await Prisma.userProfile.findMany({
        where: {
            premiumAccess: true,
            premiumExpiresAt: { lte: now },
        },
        select: {
            discordId: true,
        },
    });

    let expired = 0;
    for (const profile of expiredProfiles) {
        const result = await Prisma.userProfile.updateMany({
            where: {
                discordId: profile.discordId,
                premiumAccess: true,
                premiumExpiresAt: { lte: now },
            },
            data: {
                premiumAccess: false,
                premiumTier: "free",
            },
        });
        if (result.count < 1) continue;

        expired += 1;
        await updatePremiumRole(profile.discordId, false);
    }

    return expired;
};

/**
 * Local testing mode only: the "Premium buyer" profile resolves as premium
 * without a UserProfile write, so premium-gated surfaces can be exercised
 * locally. Guarded by LOCAL_TEST_DISABLE_AUTH inside isLocalTestPremiumUserId,
 * so this is inert in production.
 */
const localTestPremiumState = (userId: string) =>
    isLocalTestPremiumUserId(userId)
        ? { active: true, expiresAt: null as Date | null, tier: "premium" }
        : null;

export const getPremiumState = async (userId: string) => {
    const localTest = localTestPremiumState(userId);
    if (localTest) return localTest;
    const profile = await fetchUserProfile(userId);
    return resolvePremiumState(profile);
};

export const assertPremium = (profile: PremiumLike | null | undefined) => {
    if (!isPremiumActive(profile)) {
        throw new PremiumAccessError();
    }
};

export const assertPremiumUser = async (userId: string) => {
    if (isLocalTestPremiumUserId(userId)) {
        return { premiumAccess: true, premiumTier: "premium" } as PremiumLike;
    }
    const profile = await fetchUserProfile(userId);
    assertPremium(profile as PremiumLike);
    return profile as PremiumLike;
};

export const filterPremiumInventory = <T extends { id: string; requiresPremium?: boolean }>(
    items: T[],
    premiumActive: boolean
) => {
    if (premiumActive) return items;
    return items.filter((item) => !item.requiresPremium);
};

const sanitizeIdList = (input: unknown): string[] =>
    Array.isArray(input)
        ? Array.from(
              new Set(
                  input
                      .map((value) =>
                          typeof value === "string" ? value.trim() : ""
                      )
                      .filter((value) => /^\d{6,}$/.test(value))
              )
          )
        : [];

const clampNumber = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(max, value));

// Keep headroom under Discord's 100 overwrite cap.
const MAX_VOICE_PERMISSION_OVERRIDES = 96;
const MAX_VOICE_CONTROLLERS = 3;

export type PremiumVoiceVisibility = "private" | "listed" | "public";

export const normalizePremiumVoiceVisibility = (
    value: unknown
): PremiumVoiceVisibility => {
    if (typeof value !== "string") return "private";
    const normalized = value.toLowerCase();
    if (normalized === "public" || normalized === "listed" || normalized === "private") {
        return normalized;
    }
    return "private";
};

const resolveVoiceVisibility = (
    channel: VoiceChannel,
    everyoneRole: Role
): PremiumVoiceVisibility => {
    const everyonePermissions = channel.permissionsFor(everyoneRole);
    const canView = Boolean(
        everyonePermissions?.has(PermissionFlagsBits.ViewChannel)
    );
    const canConnect = Boolean(
        everyonePermissions?.has(PermissionFlagsBits.Connect)
    );
    if (!canView && !canConnect) return "private";
    if (canView && !canConnect) return "listed";
    return "public";
};

const resolvePremiumVoiceGuild = async (guildId: string) => {
    const voiceConfig = await getGuildPremiumVoiceConfig(guildId);
    if (!voiceConfig?.enabled) {
        throw new Error("Premium voice hosting is not enabled for this guild.");
    }
    const guild =
        container.client.guilds.cache.get(guildId) ??
        (await container.client.guilds.fetch(guildId));
    if (!guild) {
        throw new Error("Premium voice guild not found.");
    }
    return { guild, voiceConfig };
};

const canAccessPremiumRoom = (
    ownerId: string,
    userId: string,
    visibility: PremiumVoiceVisibility,
    whitelist: string[],
    blacklist: string[]
) => {
    if (userId === ownerId) return true;
    if (blacklist.includes(userId)) return false;
    if (visibility === "public") return true;
    return whitelist.includes(userId);
};

export const resolvePremiumVoiceAccess = (
    room: Pick<
        PremiumVoiceRoomRecord,
        "ownerId" | "controllers" | "visibility" | "whitelist" | "blacklist"
    >,
    userId: string
) => {
    const isOwner = room.ownerId === userId;
    const isController = room.controllers?.includes(userId) ?? false;
    const visibility = normalizePremiumVoiceVisibility(room.visibility);
    const canAccess = canAccessPremiumRoom(
        room.ownerId,
        userId,
        visibility,
        room.whitelist ?? [],
        room.blacklist ?? []
    );
    return { isOwner, isController, canAccess };
};

const buildArchiveName = (name: string) => {
    const trimmed = name.trim() || "Premium Lounge";
    const archived = trimmed.toLowerCase().startsWith("archived")
        ? trimmed
        : `Archived - ${trimmed}`;
    return archived.slice(0, 90);
};

const archiveVoiceChannel = async (
    channel: VoiceChannel,
    archiveCategoryId?: string,
    reason?: string
): Promise<boolean> => {
    const resolvedArchiveCategoryId =
        archiveCategoryId && channel.guild.channels.cache.has(archiveCategoryId)
            ? archiveCategoryId
            : undefined;
    const parentId = resolvedArchiveCategoryId ?? channel.parentId ?? undefined;
    const overwrites = [
        {
            id: channel.guild.roles.everyone.id,
            deny: [
                PermissionFlagsBits.Connect,
                PermissionFlagsBits.Speak,
            ],
        },
    ];
    try {
        await channel.edit(
            {
                name: buildArchiveName(channel.name),
                parent: parentId,
                userLimit: 0,
                permissionOverwrites: overwrites,
                reason,
            }
        );
        return true;
    } catch {
        return false;
    }
};

export type PremiumVoiceOptions = {
    name?: string;
    userLimit?: number;
    whitelist?: string[];
    blacklist?: string[];
    controllers?: string[];
    bitrate?: number;
    visibility?: PremiumVoiceVisibility;
};

export type PremiumVoiceRoomState = {
    id: string;
    ownerId: string;
    guildId: string;
    channelId: string;
    name: string;
    userLimit: number | null;
    whitelist: string[];
    blacklist: string[];
    controllers: string[];
    bitrate: number | null;
    expiresAt: Date | null;
    archivedAt: Date | null;
    visibility: PremiumVoiceVisibility;
    channelMissing: boolean;
};

export const upsertPremiumVoiceRoom = async (
    ownerId: string,
    guildId: string,
    options: PremiumVoiceOptions = {}
) => {
    const profile = await assertPremiumUser(ownerId);
    const premiumState = resolvePremiumState(profile);
    const { guild, voiceConfig } = await resolvePremiumVoiceGuild(guildId);
    const categoryId = voiceConfig.categoryId ?? undefined;

    const existing = await Prisma.premiumVoiceRoom.findFirst({
        where: { ownerId, guildId },
    });

    let channel =
        existing && existing.channelId
            ? await guild.channels.fetch(existing.channelId).catch(() => null)
            : null;
    const channelVisibility =
        channel && channel.type === ChannelType.GuildVoice
            ? resolveVoiceVisibility(channel as VoiceChannel, guild.roles.everyone)
            : undefined;
    const visibility = normalizePremiumVoiceVisibility(
        options.visibility ??
            existing?.visibility ??
            channelVisibility ??
            "private"
    );
    const name =
        typeof options.name === "string" && options.name.trim().length
            ? options.name.trim().slice(0, 90)
            : existing?.name ?? "Premium Lounge";
    const userLimitSeed =
        Number.isFinite(options.userLimit as number)
            ? Number(options.userLimit)
            : Number.isFinite(existing?.userLimit as number)
              ? Number(existing?.userLimit)
              : 12;
    const userLimit = clampNumber(userLimitSeed, 0, 99);

    const rawWhitelist =
        options.whitelist !== undefined
            ? sanitizeIdList(options.whitelist)
            : existing?.whitelist ?? [];
    const rawBlacklist =
        options.blacklist !== undefined
            ? sanitizeIdList(options.blacklist)
            : existing?.blacklist ?? [];
    const blacklist = rawBlacklist.filter((id) => id !== ownerId);
    const blacklistSet = new Set(blacklist);
    const whitelist = rawWhitelist.filter(
        (id) => id !== ownerId && !blacklistSet.has(id)
    );
    const maxEntries = Math.max(0, MAX_VOICE_PERMISSION_OVERRIDES - 2);
    const cappedWhitelist = whitelist.slice(0, maxEntries);
    const remaining = Math.max(0, maxEntries - cappedWhitelist.length);
    const cappedBlacklist = blacklist.slice(0, remaining);

    const rawControllers =
        options.controllers !== undefined
            ? sanitizeIdList(options.controllers)
            : existing?.controllers ?? [];
    const whitelistSet = new Set(cappedWhitelist);
    const controllersSet = new Set<string>();
    const invalidControllers: string[] = [];

    for (const controllerId of rawControllers) {
        if (controllerId === ownerId) {
            invalidControllers.push(controllerId);
            continue;
        }
        if (blacklistSet.has(controllerId)) {
            invalidControllers.push(controllerId);
            continue;
        }
        if (visibility !== "public" && !whitelistSet.has(controllerId)) {
            invalidControllers.push(controllerId);
            continue;
        }
        controllersSet.add(controllerId);
    }

    const controllers = Array.from(controllersSet);
    const controllersOverLimit = controllers.length > MAX_VOICE_CONTROLLERS;
    const cappedControllers = controllers.slice(0, MAX_VOICE_CONTROLLERS);

    if (options.controllers !== undefined) {
        if (controllersOverLimit) {
            throw new Error(
                `You can only assign up to ${MAX_VOICE_CONTROLLERS} controllers.`
            );
        }
        if (invalidControllers.length) {
            throw new Error(
                "Controllers must be allowed to access this room. Invalid controller IDs: " +
                    invalidControllers.join(", ")
            );
        }
    }

    const bitrateSeed =
        Number.isFinite(options.bitrate as number)
            ? Number(options.bitrate)
            : Number.isFinite(existing?.bitrate as number)
              ? Number(existing?.bitrate)
              : Number.isFinite(voiceConfig.bitrate as number)
                ? Number(voiceConfig.bitrate)
                : 64000;
    const bitrate = clampNumber(bitrateSeed, 8000, 96000);

    const everyoneAllow: bigint[] = [];
    const everyoneDeny: bigint[] = [];

    if (visibility === "public") {
        everyoneAllow.push(
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.Connect,
            PermissionFlagsBits.Speak
        );
    } else if (visibility === "listed") {
        everyoneAllow.push(PermissionFlagsBits.ViewChannel);
        everyoneDeny.push(PermissionFlagsBits.Connect);
    } else {
        everyoneDeny.push(
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.Connect,
            PermissionFlagsBits.Speak
        );
    }

    const overwrites: any[] = [
        {
            id: guild.roles.everyone.id,
            allow: everyoneAllow,
            deny: everyoneDeny,
        },
        {
            id: ownerId,
            allow: [
                PermissionFlagsBits.ManageChannels,
                PermissionFlagsBits.MoveMembers,
                PermissionFlagsBits.MuteMembers,
                PermissionFlagsBits.DeafenMembers,
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.Connect,
                PermissionFlagsBits.Speak,
            ],
        },
        ...cappedWhitelist.map((id) => ({
            id,
            allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.Connect,
                PermissionFlagsBits.Speak,
            ],
        })),
        ...cappedBlacklist.map((id) => ({
            id,
            deny: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.Connect,
                PermissionFlagsBits.Speak,
            ],
        })),
    ];

    if (!channel || channel.type !== ChannelType.GuildVoice) {
        channel = await guild.channels.create({
            name,
            type: ChannelType.GuildVoice,
            parent: categoryId,
            userLimit,
            bitrate,
            permissionOverwrites: overwrites,
        });
    } else {
        await channel.edit({
            name,
            parent: categoryId,
            userLimit,
            bitrate,
            permissionOverwrites: overwrites,
        });
    }

    const recordData = {
        ownerId,
        guildId,
        channelId: channel.id,
        name,
        userLimit,
        whitelist: cappedWhitelist,
        blacklist: cappedBlacklist,
        controllers: cappedControllers,
        visibility,
        bitrate,
        archivedAt: null,
        expiresAt: premiumState.expiresAt ?? null,
    };

    const record = existing
        ? await Prisma.premiumVoiceRoom.update({
              where: { id: existing.id },
              data: recordData,
          })
        : await Prisma.premiumVoiceRoom.create({
              data: recordData,
          });

    return {
        id: record.id,
        ownerId,
        guildId,
        channelId: channel.id,
        name: channel.name,
        userLimit,
        whitelist: cappedWhitelist,
        blacklist: cappedBlacklist,
        controllers: cappedControllers,
        bitrate,
        expiresAt: premiumState.expiresAt ?? null,
        archivedAt: null,
        visibility,
        channelMissing: false,
    };
};

type PremiumVoiceRoomRecord = {
    id: string;
    ownerId: string;
    guildId: string;
    channelId: string;
    name: string;
    userLimit: number | null;
    whitelist: string[];
    blacklist: string[];
    controllers: string[];
    visibility: string | PremiumVoiceVisibility;
    bitrate: number | null;
    archivedAt: Date | null;
    expiresAt: Date | null;
};

const archivePremiumVoiceRecord = async (
    record: PremiumVoiceRoomRecord,
    reason: string
) => {
    const voiceConfig = await getGuildPremiumVoiceConfig(record.guildId);
    const guild =
        container.client.guilds.cache.get(record.guildId) ??
        (await container.client.guilds.fetch(record.guildId).catch(() => null));
    if (!guild) return true;
    const channel =
        guild.channels.cache.get(record.channelId) ??
        (await guild.channels.fetch(record.channelId).catch(() => null));
    if (!channel || channel.type !== ChannelType.GuildVoice) return true;
    return archiveVoiceChannel(
        channel as VoiceChannel,
        voiceConfig.archiveCategoryId ?? undefined,
        reason
    );
};

export const getPremiumVoiceRoom = async (
    ownerId: string,
    guildId?: string
): Promise<PremiumVoiceRoomState | null> => {
    await assertPremiumUser(ownerId);
    const record = await Prisma.premiumVoiceRoom.findFirst({
        where: guildId ? { ownerId, guildId } : { ownerId },
    });
    if (!record) return null;
    const guild =
        container.client.guilds.cache.get(record.guildId) ??
        (await container.client.guilds.fetch(record.guildId).catch(() => null));
    const channel = guild
        ? await guild.channels.fetch(record.channelId).catch(() => null)
        : null;
    const voiceChannel =
        channel && channel.type === ChannelType.GuildVoice
            ? (channel as VoiceChannel)
            : null;
    const visibility =
        voiceChannel && guild && !record.archivedAt
            ? resolveVoiceVisibility(voiceChannel, guild.roles.everyone)
            : normalizePremiumVoiceVisibility(record.visibility);

    return {
        id: record.id,
        ownerId: record.ownerId,
        guildId: record.guildId,
        channelId: record.channelId,
        name: voiceChannel?.name ?? record.name,
        userLimit: voiceChannel?.userLimit ?? record.userLimit ?? null,
        whitelist: record.whitelist ?? [],
        blacklist: record.blacklist ?? [],
        controllers: record.controllers ?? [],
        bitrate: voiceChannel?.bitrate ?? record.bitrate ?? null,
        expiresAt: record.expiresAt ?? null,
        archivedAt: record.archivedAt ?? null,
        visibility,
        channelMissing: !voiceChannel,
    };
};

export const listPremiumVoiceRoomsForUser = async (userId: string) => {
    return Prisma.premiumVoiceRoom.findMany({
        where: {
            OR: [{ ownerId: userId }, { controllers: { has: userId } }],
        },
        orderBy: {
            updatedAt: "desc",
        },
    });
};

export const getPremiumVoiceRoomRecordByChannel = async (channelId: string) => {
    if (!channelId) return null;
    return Prisma.premiumVoiceRoom.findFirst({
        where: { channelId },
    });
};

export const ensurePremiumVoiceRoomActive = async (
    ownerId: string,
    guildId: string
) => {
    return upsertPremiumVoiceRoom(ownerId, guildId, {});
};

export const archivePremiumVoiceRoomByChannel = async (
    channelId: string,
    reason: string
) => {
    const record = await Prisma.premiumVoiceRoom.findFirst({
        where: { channelId },
    });
    if (!record) return false;
    if (record.archivedAt) return true;
    const archived = await archivePremiumVoiceRecord(record, reason);
    if (!archived) return false;
    await Prisma.premiumVoiceRoom.update({
        where: { id: record.id },
        data: {
            archivedAt: new Date(),
        },
    });
    return true;
};

export type PremiumVoiceMemberState = {
    userId: string;
    muted: boolean;
    deafened: boolean;
};

export const getPremiumVoiceMemberState = async (
    roomId: string,
    userId: string
) => {
    return Prisma.premiumVoiceMemberState.findFirst({
        where: { roomId, userId },
    });
};

export const listPremiumVoiceMemberStates = async (
    roomId: string,
    userIds: string[]
) => {
    if (!userIds.length) return [];
    return Prisma.premiumVoiceMemberState.findMany({
        where: {
            roomId,
            userId: { in: userIds },
        },
    });
};

export const setPremiumVoiceMemberState = async (
    roomId: string,
    userId: string,
    state: { muted: boolean; deafened: boolean }
) => {
    if (!state.muted && !state.deafened) {
        await Prisma.premiumVoiceMemberState.deleteMany({
            where: { roomId, userId },
        });
        return null;
    }

    return Prisma.premiumVoiceMemberState.upsert({
        where: {
            roomId_userId: { roomId, userId },
        },
        update: {
            muted: state.muted,
            deafened: state.deafened,
        },
        create: {
            roomId,
            userId,
            muted: state.muted,
            deafened: state.deafened,
        },
    });
};

export const removePremiumVoiceRoom = async (
    ownerId: string,
    channelId?: string,
    guildId?: string
) => {
    await assertPremiumUser(ownerId);
    const record = await Prisma.premiumVoiceRoom.findFirst({
        where: channelId
            ? { channelId, ownerId }
            : guildId
              ? { ownerId, guildId }
              : { ownerId },
    });
    if (!record) return;
    const archived = await archivePremiumVoiceRecord(
        record,
        "Premium voice room archived"
    );
    if (!archived) {
        throw new Error("Unable to archive voice room.");
    }
    await Prisma.premiumVoiceRoom.update({
        where: { id: record.id },
        data: {
            archivedAt: new Date(),
        },
    });
    return true;
};

export const archiveExpiredPremiumVoiceRooms = async () => {
    const now = new Date();
    const expiring = await Prisma.premiumVoiceRoom.findMany({
        where: {
            expiresAt: {
                lte: now,
            },
        },
    });
    if (!expiring.length) return 0;
    let archivedCount = 0;
    for (const record of expiring) {
        const profile = await fetchUserProfile(record.ownerId).catch(() => null);
        const premiumState = resolvePremiumState(profile as PremiumLike | null);
        if (premiumState.active) {
            await Prisma.premiumVoiceRoom.update({
                where: { id: record.id },
                data: {
                    expiresAt: premiumState.expiresAt ?? null,
                },
            });
            continue;
        }
        const archived = await archivePremiumVoiceRecord(
            record,
            "Premium subscription expired"
        );
        if (!archived) continue;
        await Prisma.premiumVoiceRoom.delete({
            where: { id: record.id },
        });
        archivedCount += 1;
    }
    return archivedCount;
};
