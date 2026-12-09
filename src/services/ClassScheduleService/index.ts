import { Prisma, logPrismaError } from "@utils/prisma";
import {
    canManageVinDevsStaff,
    getGuildClassHostingConfig,
    getAllGuilds,
    getMainServer,
    type GuildClassHostingConfig,
} from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { getDiscordMemberHasRole } from "@/services/StaffService/discordMemberRoles";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { container } from "@sapphire/framework";
import { ChannelType } from "discord.js";

export type ClassSessionStatus = "SCHEDULED" | "LIVE" | "COMPLETED" | "CANCELED";

export type ClassSessionRecord = {
    id: string;
    title: string;
    summary: string | null;
    topic: string | null;
    hostId: string;
    hostName: string | null;
    coHostIds: string[];
    startsAt: Date;
    endsAt: Date | null;
    durationMin: number | null;
    locationKind: string;
    locationRef: string | null;
    capacity: number | null;
    visibility: "PUBLIC" | "STAFF";
    status: ClassSessionStatus;
    startedAt: Date | null;
    endedAt: Date | null;
    hostGuildId: string | null;
    trialStatus: string;
    trialStartedAt: Date | null;
    trialEndedAt: Date | null;
    trialStreamUrl: string | null;
    streamHealth: unknown | null;
    audioHealth: unknown | null;
    attendeeSnapshot: unknown | null;
    ratingSummary: unknown | null;
    automationLog: unknown | null;
    notes: string | null;
    createdAt: Date;
    updatedAt: Date;
};

export type ClassAttendeeSnapshot = {
    capturedAt: string;
    source: "discord" | "stored" | "none";
    total: number;
    attendees: Array<{
        id: string;
        displayName: string;
        username: string;
        avatarUrl: string;
    }>;
};

export type ClassRatingSummary = {
    count: number;
    average: number | null;
    distribution: Record<string, number>;
};

const emptyRatingSummary = (): ClassRatingSummary => ({
    count: 0,
    average: null,
    distribution: { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 },
});

const healthPayload = (
    status: "pending" | "skipped",
    message: string,
    checkedAt = new Date()
) => ({
    status,
    message,
    checkedAt: checkedAt.toISOString(),
});

const appendAutomationLog = (
    existing: unknown,
    event: string,
    details: Record<string, unknown> = {}
) => {
    const current = Array.isArray(existing) ? existing : [];
    return [
        ...current.slice(-49),
        {
            event,
            at: new Date().toISOString(),
            ...details,
        },
    ];
};

const resolveClassHostingConfig = async (
    hostGuildId: string | null | undefined
): Promise<{ guildId: string | null; config: GuildClassHostingConfig }> => {
    if (hostGuildId) {
        return {
            guildId: hostGuildId,
            config: await getGuildClassHostingConfig(hostGuildId),
        };
    }
    const mainServer = await getMainServer().catch(() => null);
    if (!mainServer) {
        return {
            guildId: null,
            config: {
                enabled: false,
                botAutoJoin: true,
                checkStream: true,
                checkAudio: true,
                showStreamOnWebsite: true,
                showAttendees: true,
                collectRatings: true,
                autoLogOnEnd: true,
            },
        };
    }
    return {
        guildId: mainServer.id,
        config: await getGuildClassHostingConfig(mainServer.id),
    };
};

const postClassHostingLog = async (
    guildId: string | null | undefined,
    config: GuildClassHostingConfig,
    lines: string[]
) => {
    const content = lines.filter(Boolean).join("\n").slice(0, 1900);
    if (!content.length) return;

    const central = await sendStaffLog(
        "classes",
        { content },
        { sourceGuildId: guildId ?? null }
    );
    if (central.delivered) return;

    if (!guildId || !config.logChannelId) return;
    try {
        const guild =
            container.client.guilds.cache.get(guildId) ??
            (await container.client.guilds.fetch(guildId).catch(() => null));
        const channel = guild
            ? guild.channels.cache.get(config.logChannelId) ??
              (await guild.channels.fetch(config.logChannelId).catch(() => null))
            : null;
        if (!channel || !("send" in channel)) return;
        await channel.send({
            content,
        });
    } catch (error) {
        console.error("Failed to post class hosting log:", error);
    }
};

const findClassChannel = async (classRecord: ClassSessionRecord) => {
    const channelId = classRecord.locationRef?.trim();
    if (!channelId || !/^\d{6,}$/.test(channelId)) return null;

    const guildIds = classRecord.hostGuildId
        ? [classRecord.hostGuildId]
        : (await getAllGuilds().catch(() => [])).map((guild) => guild.id);

    for (const guildId of guildIds) {
        const guild =
            container.client.guilds.cache.get(guildId) ??
            (await container.client.guilds.fetch(guildId).catch(() => null));
        if (!guild) continue;
        const channel =
            guild.channels.cache.get(channelId) ??
            (await guild.channels.fetch(channelId).catch(() => null));
        if (
            channel &&
            (channel.type === ChannelType.GuildVoice ||
                channel.type === ChannelType.GuildStageVoice)
        ) {
            return channel;
        }
    }

    return null;
};

export const isClassHost = async (userId: string | null | undefined) => {
    if (!userId) return false;
    if (canManageVinDevsStaff(userId)) return true;
    const access = await resolveStaffAccessSnapshot(userId).catch(() => null);
    if (access && hasDepartment(access, "class_hosting")) return true;
    if (access && hasDepartment(access, "administration")) return true;
    const guilds = await getAllGuilds().catch(() => []);
    for (const guild of guilds) {
        const classHostRoleId =
            typeof (guild as { classHostRoleId?: unknown }).classHostRoleId === "string"
                ? String((guild as { classHostRoleId?: string }).classHostRoleId).trim()
                : "";
        if (!classHostRoleId) continue;
        try {
            if (await getDiscordMemberHasRole(userId, guild.id, classHostRoleId)) {
                return true;
            }
        } catch {
            // Ignore guilds the bot cannot inspect.
        }
    }
    return false;
};

export const listUpcomingPublicClasses = async (
    limit = 5
): Promise<ClassSessionRecord[]> => {
    try {
        const rows = await Prisma.classSession.findMany({
            where: {
                visibility: "PUBLIC",
                status: { in: ["SCHEDULED", "LIVE"] },
                OR: [
                    { endsAt: null, startsAt: { gte: new Date(Date.now() - 6 * 60 * 60 * 1000) } },
                    { endsAt: { gte: new Date() } },
                ],
            },
            orderBy: { startsAt: "asc" },
            take: Math.max(1, Math.min(limit, 25)),
        });
        return rows as unknown as ClassSessionRecord[];
    } catch (error) {
        logPrismaError("list upcoming public classes", error);
        return [];
    }
};

export const getNextPublicClass = async (): Promise<ClassSessionRecord | null> => {
    const [first] = await listUpcomingPublicClasses(1);
    return first ?? null;
};

export const listClassesForStaff = async (
    limit = 50
): Promise<ClassSessionRecord[]> => {
    try {
        const rows = await Prisma.classSession.findMany({
            orderBy: [{ status: "asc" }, { startsAt: "desc" }],
            take: Math.max(1, Math.min(limit, 200)),
        });
        return rows as unknown as ClassSessionRecord[];
    } catch (error) {
        logPrismaError("list classes for staff", error);
        return [];
    }
};

export const createClass = async (input: {
    title: string;
    summary?: string | null;
    topic?: string | null;
    hostId: string;
    hostName?: string | null;
    hostGuildId?: string | null;
    coHostIds?: string[];
    startsAt: Date;
    endsAt?: Date | null;
    durationMin?: number | null;
    locationKind?: string;
    locationRef?: string | null;
    capacity?: number | null;
    visibility?: "PUBLIC" | "STAFF";
    notes?: string | null;
}) => {
    return Prisma.classSession.create({
        data: {
            title: input.title,
            summary: input.summary ?? null,
            topic: input.topic ?? null,
            hostId: input.hostId,
            hostName: input.hostName ?? null,
            hostGuildId: input.hostGuildId ?? null,
            coHostIds: input.coHostIds ?? [],
            startsAt: input.startsAt,
            endsAt: input.endsAt ?? null,
            durationMin: input.durationMin ?? null,
            locationKind: input.locationKind ?? "DISCORD",
            locationRef: input.locationRef ?? null,
            capacity: input.capacity ?? null,
            visibility: input.visibility ?? "PUBLIC",
            notes: input.notes ?? null,
        },
    });
};

export const updateClass = async (
    id: string,
    input: Partial<{
        title: string;
        summary: string | null;
        topic: string | null;
        coHostIds: string[];
        startsAt: Date;
        endsAt: Date | null;
        durationMin: number | null;
        locationKind: string;
        locationRef: string | null;
        hostGuildId: string | null;
        capacity: number | null;
        visibility: "PUBLIC" | "STAFF";
        status: ClassSessionStatus;
        notes: string | null;
    }>
) => {
    return Prisma.classSession.update({
        where: { id },
        data: input as any,
    });
};

export const startClass = async (id: string) => {
    const current = (await Prisma.classSession.findUnique({
        where: { id },
    })) as unknown as ClassSessionRecord | null;
    const { guildId, config } = await resolveClassHostingConfig(
        current?.hostGuildId
    );
    const enabled = config.enabled === true;
    const now = new Date();
    const trialStreamUrl =
        enabled && config.showStreamOnWebsite
            ? config.streamPreviewUrl ?? current?.trialStreamUrl ?? null
            : current?.trialStreamUrl ?? null;

    const updated = await Prisma.classSession.update({
        where: { id },
        data: {
            status: "LIVE",
            startedAt: now,
            hostGuildId: current?.hostGuildId ?? guildId,
            trialStatus: enabled && config.botAutoJoin ? "CHECKING" : "READY",
            trialStartedAt: now,
            trialEndedAt: null,
            trialStreamUrl,
            streamHealth:
                enabled && config.checkStream
                    ? healthPayload(
                          "pending",
                          "Awaiting the class bot stream probe."
                      )
                    : healthPayload("skipped", "Stream checks are disabled."),
            audioHealth:
                enabled && config.checkAudio
                    ? healthPayload(
                          "pending",
                          "Awaiting the class bot audio probe."
                      )
                    : healthPayload("skipped", "Audio checks are disabled."),
            automationLog: appendAutomationLog(current?.automationLog, "class.started", {
                guildId: current?.hostGuildId ?? guildId,
                botAutoJoin: Boolean(enabled && config.botAutoJoin),
                checkStream: Boolean(enabled && config.checkStream),
                checkAudio: Boolean(enabled && config.checkAudio),
                showStreamOnWebsite: Boolean(enabled && config.showStreamOnWebsite),
            }),
        } as any,
    });

    await postClassHostingLog(current?.hostGuildId ?? guildId, config, [
        `Class started: ${current?.title ?? id}`,
        `Trial status: ${enabled && config.botAutoJoin ? "CHECKING" : "READY"}`,
        `Stream check: ${enabled && config.checkStream ? "enabled" : "disabled"}`,
        `Audio check: ${enabled && config.checkAudio ? "enabled" : "disabled"}`,
    ]);

    return updated;
};

export const endClass = async (id: string) => {
    const current = (await Prisma.classSession.findUnique({
        where: { id },
    })) as unknown as ClassSessionRecord | null;
    const { config } = await resolveClassHostingConfig(current?.hostGuildId);
    const attendeeSnapshot =
        current && config.showAttendees !== false
            ? await resolveClassAttendeeSnapshot(current, { persist: true })
            : current?.attendeeSnapshot ?? null;
    const ratingSummary = await summarizeClassRatings(id);

    const updated = await Prisma.classSession.update({
        where: { id },
        data: {
            status: "COMPLETED",
            endedAt: new Date(),
            trialStatus: "ENDED",
            trialEndedAt: new Date(),
            attendeeSnapshot: attendeeSnapshot as any,
            ratingSummary: ratingSummary as any,
            automationLog: appendAutomationLog(current?.automationLog, "class.ended", {
                attendeeCount:
                    attendeeSnapshot && typeof attendeeSnapshot === "object"
                        ? (attendeeSnapshot as ClassAttendeeSnapshot).total
                        : 0,
                ratingsUnlocked: config.collectRatings !== false,
                autoLogged: config.autoLogOnEnd !== false,
            }),
        } as any,
    });

    await postClassHostingLog(current?.hostGuildId, config, [
        `Class ended: ${current?.title ?? id}`,
        `Attendees detected: ${
            attendeeSnapshot && typeof attendeeSnapshot === "object"
                ? (attendeeSnapshot as ClassAttendeeSnapshot).total
                : 0
        }`,
        `Ratings submitted: ${ratingSummary.count}`,
        ratingSummary.average !== null
            ? `Average rating: ${ratingSummary.average.toFixed(2)} / 5`
            : "Average rating: none yet",
    ]);

    return updated;
};

export const cancelClass = async (id: string) => {
    return Prisma.classSession.update({
        where: { id },
        data: { status: "CANCELED" },
    });
};

export const deleteClass = async (id: string) => {
    return Prisma.classSession.delete({ where: { id } });
};

export const getClass = async (id: string): Promise<ClassSessionRecord | null> => {
    try {
        const row = await Prisma.classSession.findUnique({ where: { id } });
        return (row as unknown as ClassSessionRecord) ?? null;
    } catch (error) {
        logPrismaError("get class", error);
        return null;
    }
};

export const resolveClassAttendeeSnapshot = async (
    classRecord: ClassSessionRecord,
    options: { persist?: boolean } = {}
): Promise<ClassAttendeeSnapshot> => {
    const capturedAt = new Date().toISOString();
    const channel = await findClassChannel(classRecord).catch(() => null);

    if (!channel) {
        const stored =
            classRecord.attendeeSnapshot &&
            typeof classRecord.attendeeSnapshot === "object"
                ? (classRecord.attendeeSnapshot as ClassAttendeeSnapshot)
                : null;
        return (
            stored ?? {
                capturedAt,
                source: "none",
                total: 0,
                attendees: [],
            }
        );
    }

    const members = Array.from(channel.members.values()).filter(
        (member) => !member.user.bot
    );
    const attendees = members.map((member) => ({
        id: member.id,
        displayName: member.displayName,
        username: member.user.username,
        avatarUrl: member.user.displayAvatarURL({ extension: "png", size: 64 }),
    }));

    if (options.persist && attendees.length) {
        await Promise.all(
            attendees.map((attendee) =>
                Prisma.classSessionAttendance.upsert({
                    where: {
                        classSessionId_userId: {
                            classSessionId: classRecord.id,
                            userId: attendee.id,
                        },
                    },
                    create: {
                        classSessionId: classRecord.id,
                        userId: attendee.id,
                        displayName: attendee.displayName,
                        username: attendee.username,
                        avatarUrl: attendee.avatarUrl,
                    },
                    update: {
                        displayName: attendee.displayName,
                        username: attendee.username,
                        avatarUrl: attendee.avatarUrl,
                        leftAt: null,
                    },
                })
            )
        );
    }

    return {
        capturedAt,
        source: "discord",
        total: attendees.length,
        attendees,
    };
};

export const summarizeClassRatings = async (
    classSessionId: string
): Promise<ClassRatingSummary> => {
    const ratings = await Prisma.classSessionRating.findMany({
        where: { classSessionId },
        select: { score: true },
    });
    const summary = emptyRatingSummary();
    if (!ratings.length) return summary;

    let total = 0;
    for (const rating of ratings) {
        const score = Math.max(1, Math.min(5, Math.trunc(rating.score)));
        summary.distribution[String(score)] =
            (summary.distribution[String(score)] ?? 0) + 1;
        total += score;
    }
    summary.count = ratings.length;
    summary.average = Number((total / ratings.length).toFixed(2));
    return summary;
};

export const submitClassRating = async (input: {
    classSessionId: string;
    raterId: string;
    score: number;
    feedback?: string | null;
}) => {
    const classRecord = (await Prisma.classSession.findUnique({
        where: { id: input.classSessionId },
    })) as unknown as ClassSessionRecord | null;
    if (!classRecord) {
        throw new Error("Class not found.");
    }
    if (classRecord.status !== "COMPLETED") {
        throw new Error("Ratings unlock after the host ends the class.");
    }

    const { config } = await resolveClassHostingConfig(classRecord.hostGuildId);
    if (config.collectRatings === false) {
        throw new Error("Ratings are disabled for this class host setup.");
    }

    const score = Math.max(1, Math.min(5, Math.trunc(input.score)));
    const rating = await Prisma.classSessionRating.upsert({
        where: {
            classSessionId_raterId: {
                classSessionId: input.classSessionId,
                raterId: input.raterId,
            },
        },
        create: {
            classSessionId: input.classSessionId,
            raterId: input.raterId,
            score,
            feedback: input.feedback?.trim().slice(0, 1000) || null,
        },
        update: {
            score,
            feedback: input.feedback?.trim().slice(0, 1000) || null,
        },
    });

    const summary = await summarizeClassRatings(input.classSessionId);
    await Prisma.classSession.update({
        where: { id: input.classSessionId },
        data: {
            ratingSummary: summary as any,
            automationLog: appendAutomationLog(classRecord.automationLog, "class.rating", {
                raterId: input.raterId,
                score,
            }),
        } as any,
    });

    await postClassHostingLog(classRecord.hostGuildId, config, [
        `Class rating submitted: ${classRecord.title}`,
        `Score: ${score} / 5`,
        `Ratings submitted: ${summary.count}`,
    ]);

    return { rating, summary };
};
