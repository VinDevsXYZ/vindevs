import { container } from "@sapphire/framework";
import { ChannelType, type CategoryChannel, type Guild } from "discord.js";
import { Prisma, logPrismaError } from "@/utils/prisma";
import {
    STAFF_DEPARTMENT_KEYS,
    type StaffDepartmentKey,
} from "@/services/StaffService/definitions";
import { invalidateStaffServerScopeCache } from "@/services/StaffService/staffServerScope";

export type StaffLogCategory =
    | "moderation"
    | "automodReview"
    | "messages"
    | "members"
    | "verification"
    | "altDetection"
    | "scam"
    | "marketplace"
    | "marketplaceApprovals"
    | "applications"
    | "staff"
    | "server"
    | "classes"
    | "partnerships"
    | "ops"
    | "appeals";

export type StaffDepartmentServerConfig = { guildId: string };

export type StaffServerRecord = {
    guildId: string;
    channels: Partial<Record<StaffLogCategory, string>>;
    departmentServers: Partial<
        Record<StaffDepartmentKey, StaffDepartmentServerConfig>
    >;
    /** Channel and category IDs (across any monitored guild) whose message
     *  deletes/edits must never be mirrored to the staff logs, e.g. admin,
     *  moderation, or ticket channels where the content is itself sensitive. */
    logBlacklist: string[];
    active: boolean;
    registeredById: string;
    provisionedAt?: string | null;
};

export const STAFF_SERVER_COMMAND_CATEGORY_NAME = "VinDevs Command";

export const STAFF_LOG_CATEGORY_DEFINITIONS: Array<{
    key: StaffLogCategory;
    label: string;
    defaultChannelName: string;
    description: string;
}> = [
    {
        key: "moderation",
        label: "Moderation",
        defaultChannelName: "mod-logs",
        description:
            "Moderation actions: bans, kicks, warns, mutes, and infraction updates.",
    },
    {
        key: "automodReview",
        label: "Automod review",
        defaultChannelName: "automod-review",
        description:
            "Actionable automod queue: flagged and enforced message decisions awaiting a reviewer's confirm, dismiss, or allowlist call.",
    },
    {
        key: "messages",
        label: "Messages",
        defaultChannelName: "message-logs",
        description: "Message deletions and edits across registered guilds.",
    },
    {
        key: "members",
        label: "Members",
        defaultChannelName: "member-logs",
        description: "Member joins, leaves, and profile changes.",
    },
    {
        key: "verification",
        label: "Verification",
        defaultChannelName: "verification-logs",
        description: "Completed verifications and identity link events.",
    },
    {
        key: "altDetection",
        label: "Alt detection",
        defaultChannelName: "alt-detection",
        description: "Suspected alternate-account detections and sus logs.",
    },
    {
        key: "scam",
        label: "Scam alerts",
        defaultChannelName: "scam-alerts",
        description: "Scam investigation banlog entries and case updates.",
    },
    {
        key: "marketplace",
        label: "Marketplace",
        defaultChannelName: "marketplace-logs",
        description:
            "Marketplace activity: asset listings, portfolio publishes, and post lifecycle events.",
    },
    {
        key: "marketplaceApprovals",
        label: "Marketplace approvals",
        defaultChannelName: "marketplace-approvals",
        description:
            "Actionable marketplace review queue: post and portfolio approval cards awaiting a reviewer decision.",
    },
    {
        key: "applications",
        label: "Applications",
        defaultChannelName: "staff-applications",
        description:
            "Staff and skill application submissions and review decisions.",
    },
    {
        key: "staff",
        label: "Staff audit",
        defaultChannelName: "staff-audit",
        description:
            "Staff OS audit trail: enrollments, quotas, strikes, and promotions.",
    },
    {
        key: "server",
        label: "Server",
        defaultChannelName: "server-logs",
        description:
            "Guild registrations, configuration changes, and bot lifecycle events.",
    },
    {
        key: "classes",
        label: "Classes",
        defaultChannelName: "class-logs",
        description:
            "Class hosting lifecycle: scheduling, attendance, and completion.",
    },
    {
        key: "partnerships",
        label: "Partnerships",
        defaultChannelName: "partnership-logs",
        description: "Partnership applications and archive events.",
    },
    {
        key: "ops",
        label: "Operations",
        defaultChannelName: "ops-logs",
        description: "AI and automation operations status updates.",
    },
    {
        key: "appeals",
        label: "Appeals",
        defaultChannelName: "appeal-logs",
        description: "Infraction appeals and their outcomes.",
    },
];

const KNOWN_CATEGORY_KEYS = new Set<string>(
    STAFF_LOG_CATEGORY_DEFINITIONS.map((definition) => definition.key),
);

const CACHE_TTL_MS = 60_000;

let registrationCache: {
    record: StaffServerRecord | null;
    expiresAt: number;
} | null = null;

const invalidateStaffServerCache = () => {
    registrationCache = null;
    // Permission guards lift guild scoping inside the staff server, so their
    // copy of the registered guild ids has to drop at the same time.
    invalidateStaffServerScopeCache();
};

const parseChannels = (
    value: unknown,
): Partial<Record<StaffLogCategory, string>> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const channels: Partial<Record<StaffLogCategory, string>> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
        if (!KNOWN_CATEGORY_KEYS.has(key)) continue;
        if (typeof raw !== "string" || !raw.trim()) continue;
        channels[key as StaffLogCategory] = raw.trim();
    }
    return channels;
};

const KNOWN_DEPARTMENT_KEYS = new Set<string>(STAFF_DEPARTMENT_KEYS);

const SNOWFLAKE_PATTERN = /^\d{17,20}$/;

const parseDepartmentServers = (
    value: unknown,
): Partial<Record<StaffDepartmentKey, StaffDepartmentServerConfig>> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const servers: Partial<
        Record<StaffDepartmentKey, StaffDepartmentServerConfig>
    > = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
        if (!KNOWN_DEPARTMENT_KEYS.has(key)) continue;
        // Stored shape is { guildId }, but tolerate bare string values too.
        let guildId = "";
        if (typeof raw === "string") {
            guildId = raw.trim();
        } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
            const candidate = (raw as { guildId?: unknown }).guildId;
            if (typeof candidate === "string") guildId = candidate.trim();
        }
        if (!SNOWFLAKE_PATTERN.test(guildId)) continue;
        servers[key as StaffDepartmentKey] = { guildId };
    }
    return servers;
};

const parseBlacklist = (value: unknown): string[] => {
    if (!Array.isArray(value)) return [];
    const ids: string[] = [];
    for (const raw of value) {
        if (typeof raw !== "string") continue;
        const trimmed = raw.trim();
        if (!SNOWFLAKE_PATTERN.test(trimmed)) continue;
        if (!ids.includes(trimmed)) ids.push(trimmed);
    }
    return ids;
};

type RegistrationRow = {
    id: string;
    guildId: string;
    registeredById: string;
    channels: unknown;
    departmentServers: unknown;
    logBlacklist: unknown;
    active: boolean;
    provisionedAt: Date | null;
};

const toRecord = (row: RegistrationRow): StaffServerRecord => ({
    guildId: row.guildId,
    channels: parseChannels(row.channels),
    departmentServers: parseDepartmentServers(row.departmentServers),
    logBlacklist: parseBlacklist(row.logBlacklist),
    active: row.active,
    registeredById: row.registeredById,
    provisionedAt: row.provisionedAt ? row.provisionedAt.toISOString() : null,
});

const writeStaffServerAudit = async (
    action: string,
    actorId: string,
    metadata: Record<string, unknown>,
) => {
    await Prisma.staffAuditLog
        .create({
            data: {
                guildId: "global",
                actorId,
                action,
                metadata: JSON.stringify(metadata),
            },
        })
        .catch((error) =>
            console.error("Failed to record staff server audit:", error),
        );
};

const errorMessage = (error: unknown) =>
    error instanceof Error ? error.message : String(error);

export const getStaffServer = async (): Promise<StaffServerRecord | null> => {
    const now = Date.now();
    if (registrationCache && registrationCache.expiresAt > now) {
        return registrationCache.record;
    }
    try {
        const row = await Prisma.staffServerRegistration.findFirst({
            where: { active: true },
            orderBy: { updatedAt: "desc" },
        });
        const record = row ? toRecord(row) : null;
        registrationCache = { record, expiresAt: now + CACHE_TTL_MS };
        return record;
    } catch (error) {
        logPrismaError("Failed to load staff server registration", error);
        return null;
    }
};

export const registerStaffServer = async (
    guildId: string,
    actorId: string,
): Promise<{
    record: StaffServerRecord;
    provisioned: StaffLogCategory[];
    warnings: string[];
}> => {
    const targetGuildId = guildId.trim();
    if (!/^\d{17,20}$/.test(targetGuildId)) {
        throw new Error(
            "That doesn't look like a Discord server ID. Paste the numeric server ID (17-20 digits).",
        );
    }

    // container.client is absent entirely in web-only boots
    // (STARTUP_DISABLE_DISCORD_BOOT), fail with a clear message instead
    // of a TypeError masquerading as "not a member".
    if (!container.client?.isReady?.()) {
        throw new Error(
            "The bot is offline; staff server registration needs the bot online, try again shortly.",
        );
    }

    let guild: Guild;
    try {
        guild =
            container.client.guilds.cache.get(targetGuildId) ??
            (await container.client.guilds.fetch(targetGuildId));
    } catch {
        throw new Error(
            "The bot is not a member of that server. Invite it there first, then run the registration again.",
        );
    }

    const existing = await Prisma.staffServerRegistration.findUnique({
        where: { guildId: guild.id },
    });
    const channels = parseChannels(existing?.channels);
    const provisioned: StaffLogCategory[] = [];
    const warnings: string[] = [];

    try {
        await guild.channels.fetch();
    } catch (error) {
        warnings.push(
            `Could not list existing channels (${errorMessage(error)}); provisioning may create duplicates.`,
        );
    }

    // Drop stale mappings that no longer resolve inside the staff server.
    for (const definition of STAFF_LOG_CATEGORY_DEFINITIONS) {
        const mappedId = channels[definition.key];
        if (mappedId && !guild.channels.cache.has(mappedId)) {
            delete channels[definition.key];
        }
    }

    let category: CategoryChannel | null =
        (guild.channels.cache.find(
            (channel) =>
                channel?.type === ChannelType.GuildCategory &&
                channel.name.toLowerCase() ===
                    STAFF_SERVER_COMMAND_CATEGORY_NAME.toLowerCase(),
        ) as CategoryChannel | undefined) ?? null;

    if (!category) {
        try {
            category = await guild.channels.create({
                name: STAFF_SERVER_COMMAND_CATEGORY_NAME,
                type: ChannelType.GuildCategory,
                reason: `VinDevs staff server provisioning requested by ${actorId}`,
            });
        } catch (error) {
            warnings.push(
                `Could not create the "${STAFF_SERVER_COMMAND_CATEGORY_NAME}" category (${errorMessage(error)}). Log channels will be created at the server root.`,
            );
        }
    }

    for (const definition of STAFF_LOG_CATEGORY_DEFINITIONS) {
        if (channels[definition.key]) continue;

        const namedChannels = guild.channels.cache.filter(
            (channel) =>
                channel?.type === ChannelType.GuildText &&
                channel.name === definition.defaultChannelName,
        );
        const existingChannel = category
            ? (namedChannels.find(
                  (channel) => channel.parentId === category?.id,
              ) ?? namedChannels.first())
            : namedChannels.first();

        if (existingChannel) {
            channels[definition.key] = existingChannel.id;
            provisioned.push(definition.key);
            continue;
        }

        try {
            const created = await guild.channels.create({
                name: definition.defaultChannelName,
                type: ChannelType.GuildText,
                ...(category ? { parent: category.id } : {}),
                topic: definition.description,
                reason: `VinDevs staff server provisioning requested by ${actorId}`,
            });
            channels[definition.key] = created.id;
            provisioned.push(definition.key);
        } catch (error) {
            warnings.push(
                `Could not create #${definition.defaultChannelName} (${errorMessage(error)}).`,
            );
        }
    }

    const row = await Prisma.staffServerRegistration.upsert({
        where: { guildId: guild.id },
        update: {
            registeredById: actorId,
            channels,
            active: true,
            provisionedAt: new Date(),
        },
        create: {
            guildId: guild.id,
            registeredById: actorId,
            channels,
            active: true,
            provisionedAt: new Date(),
        },
    });

    // Singleton registry: registering a different guild replaces the old one.
    // The stale row is only removed after the new row is committed so a crash
    // or DB error mid-registration never leaves the system unregistered; if
    // two rows briefly coexist, getStaffServer picks the freshest active row.
    await Prisma.staffServerRegistration.deleteMany({
        where: { guildId: { not: guild.id } },
    });
    invalidateStaffServerCache();

    void writeStaffServerAudit("staff_server.register", actorId, {
        guildId: guild.id,
        provisioned,
        warnings,
    });

    return { record: toRecord(row), provisioned, warnings };
};

export const setStaffLogChannel = async (
    category: StaffLogCategory,
    channelId: string | null,
    actorId: string,
): Promise<StaffServerRecord> => {
    const row = await Prisma.staffServerRegistration.findFirst({
        where: { active: true },
        orderBy: { updatedAt: "desc" },
    });
    if (!row) {
        throw new Error(
            "No staff server is registered yet. Run /staffserver register first.",
        );
    }

    const channels = parseChannels(row.channels);
    const trimmedChannelId = channelId?.trim() ?? "";
    if (trimmedChannelId) {
        // Only accept channels that resolve inside the registered staff
        // server, so staff logs can never be routed into a foreign guild.
        if (!container.client?.isReady?.()) {
            throw new Error(
                "The bot is offline; channel mappings cannot be verified right now, try again shortly.",
            );
        }
        let staffGuild: Guild | null = null;
        try {
            staffGuild =
                container.client.guilds.cache.get(row.guildId) ??
                (await container.client.guilds.fetch(row.guildId));
        } catch {
            staffGuild = null;
        }
        if (!staffGuild) {
            throw new Error(
                "The bot cannot access the registered staff server right now, try again shortly.",
            );
        }
        // Guild-scoped fetch inherently rejects channels from other guilds.
        const channel = await staffGuild.channels
            .fetch(trimmedChannelId)
            .catch(() => null);
        if (!channel || !channel.isSendable()) {
            throw new Error(
                "That channel is not a text channel in the registered staff server.",
            );
        }
        channels[category] = trimmedChannelId;
    } else {
        delete channels[category];
    }

    const updated = await Prisma.staffServerRegistration.update({
        where: { id: row.id },
        data: { channels },
    });
    invalidateStaffServerCache();

    void writeStaffServerAudit("staff_server.channel_set", actorId, {
        category,
        channelId: trimmedChannelId || null,
    });

    return toRecord(updated);
};

export const setDepartmentServer = async (
    department: StaffDepartmentKey,
    guildId: string | null,
    actorId: string,
): Promise<StaffServerRecord> => {
    if (!KNOWN_DEPARTMENT_KEYS.has(department)) {
        throw new Error("Unknown staff department.");
    }

    const row = await Prisma.staffServerRegistration.findFirst({
        where: { active: true },
        orderBy: { updatedAt: "desc" },
    });
    if (!row) {
        throw new Error(
            "No staff server is registered yet. Run /staffserver register first.",
        );
    }

    const departmentServers = parseDepartmentServers(row.departmentServers);
    const trimmedGuildId = guildId?.trim() ?? "";
    if (trimmedGuildId) {
        if (!SNOWFLAKE_PATTERN.test(trimmedGuildId)) {
            throw new Error(
                "That doesn't look like a Discord server ID. Paste the numeric server ID (17-20 digits).",
            );
        }
        // Only accept guilds the bot can actually see, so enrollment invites
        // for this department are never pointed at an unreachable server.
        if (!container.client?.isReady?.()) {
            throw new Error(
                "The bot is offline; department servers cannot be verified right now, try again shortly.",
            );
        }
        let departmentGuild: Guild | null = null;
        try {
            departmentGuild =
                container.client.guilds.cache.get(trimmedGuildId) ??
                (await container.client.guilds.fetch(trimmedGuildId));
        } catch {
            departmentGuild = null;
        }
        if (!departmentGuild) {
            throw new Error(
                "The bot is not a member of that server. Invite it there first, then set the department server again.",
            );
        }
        departmentServers[department] = { guildId: departmentGuild.id };
    } else {
        delete departmentServers[department];
    }

    const updated = await Prisma.staffServerRegistration.update({
        where: { id: row.id },
        data: { departmentServers },
    });
    invalidateStaffServerCache();

    void writeStaffServerAudit("staff_server.department_set", actorId, {
        department,
        guildId: trimmedGuildId || null,
    });

    return toRecord(updated);
};

const mutateLogBlacklist = async (
    channelId: string,
    actorId: string,
    action: "add" | "remove",
): Promise<{ record: StaffServerRecord; changed: boolean }> => {
    const trimmed = channelId.trim();
    if (!SNOWFLAKE_PATTERN.test(trimmed)) {
        throw new Error(
            "That doesn't look like a Discord channel ID. Paste the numeric channel or category ID (17-20 digits).",
        );
    }

    const row = await Prisma.staffServerRegistration.findFirst({
        where: { active: true },
        orderBy: { updatedAt: "desc" },
    });
    if (!row) {
        throw new Error(
            "No staff server is registered yet. Run /staffserver register first.",
        );
    }

    const blacklist = parseBlacklist(row.logBlacklist);
    const present = blacklist.includes(trimmed);
    let changed = false;
    if (action === "add" && !present) {
        blacklist.push(trimmed);
        changed = true;
    } else if (action === "remove" && present) {
        const index = blacklist.indexOf(trimmed);
        blacklist.splice(index, 1);
        changed = true;
    }

    if (!changed) {
        return { record: toRecord(row), changed };
    }

    const updated = await Prisma.staffServerRegistration.update({
        where: { id: row.id },
        data: { logBlacklist: blacklist },
    });
    invalidateStaffServerCache();

    void writeStaffServerAudit(`staff_server.blacklist_${action}`, actorId, {
        channelId: trimmed,
    });

    return { record: toRecord(updated), changed };
};

/** Add a channel or category ID to the message-log blacklist so its deletes
 *  and edits are never mirrored to the staff logs. */
export const addLogBlacklistChannel = (channelId: string, actorId: string) =>
    mutateLogBlacklist(channelId, actorId, "add");

/** Remove a channel or category ID from the message-log blacklist. */
export const removeLogBlacklistChannel = (channelId: string, actorId: string) =>
    mutateLogBlacklist(channelId, actorId, "remove");

export const unregisterStaffServer = async (actorId: string): Promise<void> => {
    await Prisma.staffServerRegistration.deleteMany({});
    invalidateStaffServerCache();

    void writeStaffServerAudit("staff_server.unregister", actorId, {});
};
