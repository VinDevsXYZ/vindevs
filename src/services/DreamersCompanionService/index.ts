import Configuration from "@/Configuration";
import { Prisma } from "@utils/prisma";
import { container } from "@sapphire/framework";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    Client as DiscordClient,
    ContainerBuilder,
    Events,
    GatewayIntentBits,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    ModalBuilder,
    Partials,
    REST,
    Routes,
    TextDisplayBuilder,
    TextInputBuilder,
    TextInputStyle,
    type ButtonInteraction,
    type ChatInputCommandInteraction,
    type Interaction,
    type Message,
    type ModalSubmitInteraction,
} from "discord.js";
import { randomUUID } from "node:crypto";
import { DREAMERS_SECRET_GUILD_ID } from "@/services/GuildVisibilityService";

const CONFIG_CACHE_TTL_MS = 30_000;
const DRAFT_TTL_MS = 30 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60_000;
const PROMISE_REMINDER_HOURS = [6, 12, 24] as const;
const TOMORROW_PROMPT_TEXT = "What am I doing tomorrow?";
const ACHIEVEMENT_STAR_EMOJI = "<a:RollingAchievementStar:1475771942282723500>";
const ACHIEVEMENT_ANNOUNCEMENT = `${ACHIEVEMENT_STAR_EMOJI} New Achievement Acquired!`;
const DREAMERS_MEDIA_BASE_URL = `${Configuration.webApp.baseUrl.replace(/\/+$/, "")}/dreamers`;
const STARFALL_GIF_URL = `${DREAMERS_MEDIA_BASE_URL}/space-star.gif`;
const DREAMCORE_TV_GIF_URL = `${DREAMERS_MEDIA_BASE_URL}/dreamcore-stalcraftx.gif`;
const DREAMCORE_BEACH_GIF_URL = `${DREAMERS_MEDIA_BASE_URL}/beach-aesthetic.gif`;
const PROMISE_SNOOZE_PRESET_MINUTES = [30, 60, 180, 720] as const;
const PROMISE_SNOOZE_MIN_MINUTES = 5;
const PROMISE_SNOOZE_MAX_MINUTES = 10_080;
const PROMISE_SNOOZE_META_PREFIX = "__DREAMER_SNOOZE__:";
const PROMISE_NO_REASON_FIELD_ID = "reason";
const PROMISE_NO_RETRY_FIELD_ID = "retry";
const PROMISE_NO_FALLBACK_FIELD_ID = "fallback";
const TOMORROW_GOAL_FIELD_ID = "goal";
const TOMORROW_FIRST_STEP_FIELD_ID = "first_step";
const TOMORROW_TIME_BLOCK_FIELD_ID = "time_block";
const TOMORROW_BACKUP_FIELD_ID = "backup";
export { DREAMERS_SECRET_GUILD_ID };

export const DREAMER_PROMISE_YES_PREFIX = "DREAMER_PROMISE_YES:";
export const DREAMER_PROMISE_NO_PREFIX = "DREAMER_PROMISE_NO:";
export const DREAMER_PROMISE_REASON_MODAL_PREFIX = "DREAMER_PROMISE_REASON:";
export const DREAMER_PROMISE_SNOOZE_PREFIX = "DREAMER_PROMISE_SNOOZE:";
export const DREAMER_PROMISE_SNOOZE_CUSTOM_PREFIX =
    "DREAMER_PROMISE_SNOOZE_CUSTOM:";
export const DREAMER_PROMISE_SNOOZE_MODAL_PREFIX =
    "DREAMER_PROMISE_SNOOZE_MODAL:";

export const DREAMER_TOMORROW_OPEN_PREFIX = "DREAMER_TOMORROW_OPEN:";
export const DREAMER_TOMORROW_MODAL_PREFIX = "DREAMER_TOMORROW_MODAL:";
export const DREAMER_TOMORROW_EDIT_MODAL_PREFIX =
    "DREAMER_TOMORROW_MODAL_EDIT:";
export const DREAMER_TOMORROW_CONFIRM_PREFIX = "DREAMER_TOMORROW_CONFIRM:";
export const DREAMER_TOMORROW_EDIT_PREFIX = "DREAMER_TOMORROW_EDIT:";
export const DREAMER_TOMORROW_CANCEL_PREFIX = "DREAMER_TOMORROW_CANCEL:";
export const DREAMER_TOMORROW_BACK_PREFIX = "DREAMER_TOMORROW_BACK:";
export const DREAMER_TOMORROW_CANCEL_FINAL_PREFIX =
    "DREAMER_TOMORROW_CANCEL_FINAL:";
const DREAMER_WHOAMI_PREV_PREFIX = "DREAMER_WHOAMI_PREV:";
const DREAMER_WHOAMI_NEXT_PREFIX = "DREAMER_WHOAMI_NEXT:";
const WHOAMI_SESSION_TTL_MS = 2 * 60 * 1000;

type CachedConfig = {
    expiresAt: number;
    value: Awaited<ReturnType<typeof Prisma.dreamCompanionConfig.findUnique>>;
};

type TomorrowPlanDraft = {
    id: string;
    promptId: string;
    guildId: string;
    channelId: string;
    userId: string;
    content: string;
    createdAt: number;
    updatedAt: number;
};

type TomorrowPreviewMode = "preview" | "confirm-cancel" | "saved" | "cancelled";
type DreamersSendableChannel = {
    id: string;
    send: (payload: Record<string, unknown>) => Promise<any>;
    messages: {
        fetch: (messageId: string) => Promise<any>;
    };
};
type DreamersMediaItem = {
    url: string;
    description: string;
};
type WhoAmIPageData = {
    title: string;
    body: string;
    accentColor?: number;
    mediaItems?: DreamersMediaItem[];
};
type DreamersRuntimeClient = {
    isReady: () => boolean;
    user: { id: string; username: string } | null;
    users: {
        fetch: (id: string) => Promise<any>;
    };
    channels: {
        cache: {
            get: (id: string) => any;
        };
        fetch: (id: string) => Promise<any>;
    };
    guilds: {
        cache: {
            get: (id: string) => any;
        };
        fetch: (id: string) => Promise<any>;
    };
};
type WhoAmISession = {
    id: string;
    guildId: string;
    userId: string;
    pages: WhoAmIPageData[];
    pageIndex: number;
    expiresAt: number;
};
type PromiseCheckWithPromise = {
    id: string;
    stageHours: number;
    dueAt: Date;
    reminderMessageId: string | null;
    status: "PENDING" | "YES" | "NO";
    promise: {
        channelId: string;
        userId: string;
        promiseText: string;
    };
};
type PromiseNoResponseDetails = {
    reason: string;
    retry: string;
    fallback: string;
};
type TomorrowPlanFields = {
    goal: string;
    firstStep: string;
    timeBlock: string;
    backup: string;
};

const configCache = new Map<string, CachedConfig>();
const tomorrowDrafts = new Map<string, TomorrowPlanDraft>();
const whoAmISessions = new Map<string, WhoAmISession>();

let schedulerTimer: NodeJS.Timeout | null = null;
let dreamersDedicatedClient: DiscordClient | null = null;
let dreamersDedicatedClientLoginPromise: Promise<void> | null = null;
let dreamersDedicatedClientLoginError: string | null = null;

const isUniqueConstraintError = (error: unknown) => {
    if (!error || typeof error !== "object") return false;
    return (error as { code?: unknown }).code === "P2002";
};

const normalizeChannelId = (value: unknown) =>
    typeof value === "string" && value.trim().length > 0
        ? value.trim()
        : null;

const normalizeMessageContent = (value: string, maxLength = 700) => {
    const compact = value.trim().replace(/\s+/g, " ");
    if (!compact.length) return "";
    if (compact.length <= maxLength) return compact;
    return `${compact.slice(0, Math.max(0, maxLength - 3))}...`;
};

const normalizeMultilineMessageContent = (
    value: string,
    maxLength = 1_200,
    lineMaxLength = 320
) => {
    const lines = value
        .replace(/\r/g, "")
        .split("\n")
        .map((line) => normalizeMessageContent(line, lineMaxLength))
        .filter(Boolean);
    const joined = lines.join("\n").trim();
    if (!joined.length) return "";
    if (joined.length <= maxLength) return joined;
    return `${joined.slice(0, Math.max(0, maxLength - 3))}...`;
};

const formatDate = (value: Date | null | undefined) => {
    if (!value) return "Unknown date";
    if (!Number.isFinite(value.getTime())) return "Unknown date";
    return value.toLocaleString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    });
};

const formatSnoozeLabel = (minutes: number) => {
    if (minutes % (60 * 24) === 0) {
        return `${minutes / (60 * 24)}d`;
    }
    if (minutes % 60 === 0) {
        return `${minutes / 60}h`;
    }
    return `${minutes}m`;
};

const normalizeSnoozeMinutes = (value: number) => {
    if (!Number.isFinite(value)) return null;
    const floored = Math.floor(value);
    if (
        floored < PROMISE_SNOOZE_MIN_MINUTES ||
        floored > PROMISE_SNOOZE_MAX_MINUTES
    ) {
        return null;
    }
    return floored;
};

const parseSnoozeMinutes = (input: string) => {
    const normalized = input.trim().toLowerCase();
    if (!normalized.length) return null;

    const directMatch = normalized.match(/^(\d+)$/);
    if (directMatch) {
        return normalizeSnoozeMinutes(Number(directMatch[1]));
    }

    const unitMatch = normalized.match(
        /^(\d+)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$/
    );
    if (!unitMatch) return null;

    const amount = Number(unitMatch[1]);
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const unit = unitMatch[2];
    const multiplier =
        unit.startsWith("h") ? 60 : unit.startsWith("d") ? 60 * 24 : 1;
    return normalizeSnoozeMinutes(amount * multiplier);
};

const encodeSnoozeMeta = (minutes: number) =>
    `${PROMISE_SNOOZE_META_PREFIX}${minutes}`;

const readSnoozeMeta = (value: string | null | undefined) => {
    if (!value?.startsWith(PROMISE_SNOOZE_META_PREFIX)) return null;
    const minutes = Number(value.slice(PROMISE_SNOOZE_META_PREFIX.length));
    return normalizeSnoozeMinutes(minutes);
};

const privateInteractionFlags = (
    interaction: { guildId: string | null },
    includeComponentsV2 = false
) => {
    const flags: ("Ephemeral" | "IsComponentsV2")[] = [];
    if (interaction.guildId) flags.push("Ephemeral");
    if (includeComponentsV2) flags.push("IsComponentsV2");
    return flags.length ? { flags } : {};
};

const readModalTextInput = (
    interaction: ModalSubmitInteraction,
    fieldId: string
) => {
    try {
        return interaction.fields.getTextInputValue(fieldId);
    } catch {
        return "";
    }
};

const buildPromiseNoResponseDetails = (input: PromiseNoResponseDetails) =>
    [
        `Why it slipped: ${normalizeMessageContent(input.reason, 260)}`,
        `When I'll try again: ${normalizeMessageContent(input.retry, 140)}`,
        `My smaller comeback step: ${normalizeMessageContent(input.fallback, 220)}`,
    ].join("\n");

const parsePromiseNoResponseDetails = (
    value: string | null | undefined
): PromiseNoResponseDetails | null => {
    if (!value?.trim()) return null;
    const lines = value
        .replace(/\r/g, "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    if (!lines.length) return null;

    const reasonLine = lines.find((line) => line.startsWith("Why it slipped:"));
    const retryLine = lines.find((line) =>
        line.startsWith("When I'll try again:")
    );
    const fallbackLine = lines.find((line) =>
        line.startsWith("My smaller comeback step:")
    );

    if (!reasonLine || !retryLine || !fallbackLine) return null;
    return {
        reason: reasonLine.replace("Why it slipped:", "").trim(),
        retry: retryLine.replace("When I'll try again:", "").trim(),
        fallback: fallbackLine
            .replace("My smaller comeback step:", "")
            .trim(),
    };
};

const formatPromiseNoResponseDetails = (
    value: string | null | undefined,
    maxReasonLength = 220
) => {
    const parsed = parsePromiseNoResponseDetails(value);
    if (!parsed) {
        return value?.trim()
            ? [`What happened: ${normalizeMessageContent(value, maxReasonLength)}`]
            : [];
    }
    return [
        `Why it slipped: ${normalizeMessageContent(parsed.reason, maxReasonLength)}`,
        `When you'll try again: ${normalizeMessageContent(parsed.retry, 140)}`,
        `Smaller comeback step: ${normalizeMessageContent(parsed.fallback, 180)}`,
    ];
};

const normalizeDraftContent = (value: string, maxLength = 1_600) => {
    const cleaned = value
        .replace(/\r/g, "")
        .split("\n")
        .map((line) => line.trim())
        .filter((line, index, list) => !(line.length === 0 && !list[index - 1]))
        .join("\n")
        .trim();
    if (!cleaned.length) return "";
    if (cleaned.length <= maxLength) return cleaned;
    return `${cleaned.slice(0, Math.max(0, maxLength - 3))}...`;
};

export const parseTomorrowPlanFields = (
    content: string | null | undefined
): TomorrowPlanFields => {
    const safe = content?.trim() ?? "";
    if (!safe.length) {
        return {
            goal: "",
            firstStep: "",
            timeBlock: "",
            backup: "",
        };
    }

    const lines = safe
        .replace(/\r/g, "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);

    const getValue = (label: string) =>
        lines.find((line) => line.startsWith(label))?.slice(label.length).trim() ??
        "";

    const parsed = {
        goal: getValue("Main focus:"),
        firstStep: getValue("First move:"),
        timeBlock: getValue("Time window:"),
        backup: getValue("Backup move:"),
    };

    if (Object.values(parsed).some((value) => value.length > 0)) {
        return parsed;
    }

    return {
        goal: normalizeMessageContent(safe, 160),
        firstStep: "",
        timeBlock: "",
        backup: "",
    };
};

export const buildTomorrowPlanContent = (fields: TomorrowPlanFields) =>
    normalizeDraftContent(
        [
            `Main focus: ${normalizeMessageContent(fields.goal, 180)}`,
            `First move: ${normalizeMessageContent(fields.firstStep, 260)}`,
            `Time window: ${normalizeMessageContent(fields.timeBlock, 140)}`,
            `Backup move: ${normalizeMessageContent(fields.backup, 240)}`,
        ].join("\n")
    );

const buildTomorrowPlanDisplayLines = (fields: TomorrowPlanFields) => [
    `Main focus: ${fields.goal || "Not set yet"}`,
    `First move: ${fields.firstStep || "Not set yet"}`,
    `Time window: ${fields.timeBlock || "Not set yet"}`,
    `Backup move: ${fields.backup || "Not set yet"}`,
];

const dateKeyUtc = (value = new Date()) => value.toISOString().slice(0, 10);

const normalizeGateValue = (value: string | null | undefined) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
};

const decodeDiscordTokenClientId = (token: string) => {
    const firstSegment = token.split(".")[0]?.trim();
    if (!firstSegment) return null;
    try {
        const decoded = Buffer.from(firstSegment, "base64url").toString("utf8");
        return /^\d{15,22}$/.test(decoded) ? decoded : null;
    } catch {
        try {
            const decoded = Buffer.from(firstSegment, "base64").toString("utf8");
            return /^\d{15,22}$/.test(decoded) ? decoded : null;
        } catch {
            return null;
        }
    }
};

const getConfiguredSecretToken = () => {
    const direct = normalizeGateValue(Configuration.secretBot.clientToken);
    if (direct) {
        return {
            token: direct,
            source: "SECRET_BOT_TOKEN" as const,
        };
    }

    const expectedClientId = normalizeGateValue(Configuration.secretBot.clientId);
    if (!expectedClientId) return null;

    for (const token of Configuration.discordApp.messaging.dmTokens) {
        if (decodeDiscordTokenClientId(token) === expectedClientId) {
            return {
                token,
                source: "DISCORD_DM_TOKENS" as const,
            };
        }
    }
    return null;
};

const isDedicatedClientMode = () => {
    const resolved = getConfiguredSecretToken();
    if (!resolved?.token) return false;
    return resolved.token !== Configuration.discordApp.bot.clientToken.trim();
};

const getDreamersRuntimeClient = (): DreamersRuntimeClient | null => {
    if (isDedicatedClientMode()) {
        return dreamersDedicatedClient as unknown as DreamersRuntimeClient | null;
    }
    return container.client as unknown as DreamersRuntimeClient;
};

const isDreamersRuntimeClientReady = () => {
    const client = getDreamersRuntimeClient();
    return Boolean(client?.isReady() && client.user);
};

export const getDreamersCompanionBotIdentity = () => {
    const client = getDreamersRuntimeClient();
    const configuredToken = getConfiguredSecretToken();
    const expectedClientId = normalizeGateValue(Configuration.secretBot.clientId);
    const availableDmClientIds = Configuration.discordApp.messaging.dmTokens
        .map((token) => decodeDiscordTokenClientId(token))
        .filter((value): value is string => Boolean(value));
    const tokenIssue =
        expectedClientId && !configuredToken
            ? `No token was found for SECRET_CLIENT_ID=${expectedClientId}. Set SECRET_BOT_TOKEN for that bot, or include its token in DISCORD_DM_TOKENS. Available DM token client IDs: ${availableDmClientIds.length ? availableDmClientIds.join(", ") : "none"}.`
            : null;
    return {
        id: client?.user?.id ?? null,
        username: client?.user?.username ?? null,
        ready: isDreamersRuntimeClientReady(),
        usingDedicatedClient: isDedicatedClientMode(),
        dedicatedTokenSource: configuredToken?.source ?? null,
        dedicatedTokenResolved: Boolean(configuredToken?.token),
        availableDmClientIds,
        dedicatedTokenIssue: tokenIssue,
        loginError: isDedicatedClientMode() ? dreamersDedicatedClientLoginError : null,
    };
};

export const isDreamersCompanionDedicatedClientMode = () =>
    isDedicatedClientMode();

export const getDreamersCompanionGatewayClient = () => getDreamersRuntimeClient();

const resolveTextChannel = async (channelId: string | null | undefined) => {
    if (!channelId) return null;
    const client = getDreamersRuntimeClient();
    if (!client || !isDreamersRuntimeClientReady()) return null;
    try {
        const fetched =
            client.channels.cache.get(channelId) ??
            (await client.channels.fetch(channelId));
        if (!fetched) return null;
        if (!fetched.isTextBased()) return null;
        if (fetched.isDMBased()) return null;
        if (typeof (fetched as { send?: unknown }).send !== "function") {
            return null;
        }
        const messageManager = (fetched as { messages?: { fetch?: unknown } })
            .messages;
        if (!messageManager || typeof messageManager.fetch !== "function") {
            return null;
        }
        return fetched as unknown as DreamersSendableChannel;
    } catch {
        return null;
    }
};

const resolveDmRecipient = async (userId: string) => {
    const client = getDreamersRuntimeClient();
    if (!client || !isDreamersRuntimeClientReady()) return null;
    try {
        const user = await client.users.fetch(userId);
        if (!user) return null;
        if (typeof (user as { send?: unknown }).send !== "function") {
            return null;
        }
        return user as unknown as {
            send: (payload: Record<string, unknown>) => Promise<any>;
        };
    } catch {
        return null;
    }
};

const baseContainer = (accent = 0x5865f2) =>
    new ContainerBuilder().setAccentColor(accent);

const buildMediaGallery = (items: DreamersMediaItem[]) => {
    const gallery = new MediaGalleryBuilder();
    for (const item of items) {
        gallery.addItems(
            new MediaGalleryItemBuilder()
                .setURL(item.url)
                .setDescription(item.description)
        );
    }
    return gallery;
};

const DREAMER_VIBE_MEDIA: DreamersMediaItem[] = [
    { url: STARFALL_GIF_URL, description: "Starfall vibe" },
    { url: DREAMCORE_TV_GIF_URL, description: "Dreamcore TV vibe" },
    { url: DREAMCORE_BEACH_GIF_URL, description: "Dreamcore beach vibe" },
];

export const getDreamersCompanionClientGate = () => {
    const expectedClientId = normalizeGateValue(Configuration.secretBot.clientId);
    const primaryClientId = normalizeGateValue(Configuration.discordApp.bot.clientId);
    const activeClientId = normalizeGateValue(
        getDreamersCompanionBotIdentity().id
    );
    const runningPrimaryFallback = Boolean(
        expectedClientId &&
            primaryClientId &&
            activeClientId &&
            activeClientId === primaryClientId &&
            activeClientId !== expectedClientId
    );
    const clientMatches = expectedClientId
        ? Boolean(activeClientId && activeClientId === expectedClientId)
        : true;
    return {
        expectedClientId,
        primaryClientId,
        activeClientId,
        runningPrimaryFallback,
        clientMatches,
    };
};

export const getDreamersCompanionInstanceGate = () => {
    const expectedInstanceId = normalizeGateValue(Configuration.secretBot.instanceId);
    const activeInstanceId = normalizeGateValue(
        Configuration.secretBot.currentInstanceId
    );
    const instanceMatches = expectedInstanceId
        ? Boolean(activeInstanceId && activeInstanceId === expectedInstanceId)
        : true;
    return {
        expectedInstanceId,
        activeInstanceId,
        instanceMatches,
    };
};

export const getDreamersCompanionRuntimeGate = () => {
    const envEnabled = Boolean(Configuration.secretBot.environment?.trim());
    const clientGate = getDreamersCompanionClientGate();
    const instanceGate = getDreamersCompanionInstanceGate();
    const botReady = isDreamersRuntimeClientReady();
    const runtimeEnabled =
        envEnabled &&
        clientGate.clientMatches &&
        instanceGate.instanceMatches &&
        botReady;
    return {
        envEnabled,
        clientGate,
        instanceGate,
        botReady,
        runtimeEnabled,
    };
};

export const isDreamersCompanionRuntimeEnabled = () => {
    return getDreamersCompanionRuntimeGate().runtimeEnabled;
};

const invalidateConfigCache = (guildId: string) => {
    configCache.delete(guildId);
};

export const getDreamersCompanionConfig = async (guildId: string) => {
    const key = guildId.trim();
    if (!key.length) return null;
    if (key !== DREAMERS_SECRET_GUILD_ID) return null;

    const now = Date.now();
    const cached = configCache.get(key);
    if (cached && cached.expiresAt > now) {
        return cached.value;
    }

    const value = await Prisma.dreamCompanionConfig.findUnique({
        where: { guildId: key },
    });

    configCache.set(key, {
        value,
        expiresAt: now + CONFIG_CACHE_TTL_MS,
    });

    return value;
};

export const listDreamersCompanionConfigs = async () =>
    Prisma.dreamCompanionConfig.findMany({
        where: { enabled: true },
    });

export const upsertDreamersCompanionConfig = async (input: {
    guildId: string;
    enabled: boolean;
    dreamsChannelId?: string | null;
    talkOutLoudChannelId?: string | null;
    tomorrowChannelId?: string | null;
    achievementsChannelId?: string | null;
    actorId?: string | null;
}) => {
    const guildId = input.guildId.trim();
    if (!guildId.length) {
        throw new Error("Guild is required.");
    }
    if (guildId !== DREAMERS_SECRET_GUILD_ID) {
        throw new Error("Dreamer's Companion can only be configured in the secret guild.");
    }

    const payload = {
        enabled: Boolean(input.enabled),
        dreamsChannelId: normalizeChannelId(input.dreamsChannelId),
        talkOutLoudChannelId: normalizeChannelId(input.talkOutLoudChannelId),
        tomorrowChannelId: normalizeChannelId(input.tomorrowChannelId),
        achievementsChannelId: normalizeChannelId(input.achievementsChannelId),
        updatedById: normalizeChannelId(input.actorId),
    };

    const createdById = normalizeChannelId(input.actorId);

    const config = await Prisma.dreamCompanionConfig.upsert({
        where: { guildId },
        update: payload,
        create: {
            guildId,
            createdById,
            ...payload,
        },
    });

    invalidateConfigCache(guildId);
    return config;
};

const createPromiseChecklines = (baseDate: Date) =>
    PROMISE_REMINDER_HOURS.map((hours) => ({
        stageHours: hours,
        dueAt: new Date(baseDate.getTime() + hours * 60 * 60 * 1000),
    }));

const storePromiseFromMessage = async (message: Message, promiseText: string) => {
    if (!message.guildId) return;

    const promise = await Prisma.dreamCompanionPromise.upsert({
        where: {
            guildId_messageId: {
                guildId: message.guildId,
                messageId: message.id,
            },
        },
        update: {
            promiseText,
        },
        create: {
            guildId: message.guildId,
            channelId: message.channelId,
            messageId: message.id,
            userId: message.author.id,
            promiseText,
            createdAt: message.createdAt,
        },
    });

    const checks = createPromiseChecklines(message.createdAt);
    await Promise.all(
        checks.map((check) =>
            Prisma.dreamCompanionPromiseCheck.upsert({
                where: {
                    promiseId_stageHours: {
                        promiseId: promise.id,
                        stageHours: check.stageHours,
                    },
                },
                update: {},
                create: {
                    promiseId: promise.id,
                    stageHours: check.stageHours,
                    dueAt: check.dueAt,
                },
            })
        )
    );
};

const storeDreamFromMessage = async (message: Message, content: string) => {
    if (!message.guildId || !content.length) return;
    try {
        await Prisma.dreamCompanionDream.create({
            data: {
                guildId: message.guildId,
                channelId: message.channelId,
                messageId: message.id,
                userId: message.author.id,
                content,
                createdAt: message.createdAt,
            },
        });
    } catch (error) {
        if (isUniqueConstraintError(error)) return;
        throw error;
    }
};

const storeAchievementFromMessage = async (message: Message, content: string) => {
    if (!message.guildId || !content.length) return false;
    try {
        await Prisma.dreamCompanionAchievement.create({
            data: {
                guildId: message.guildId,
                channelId: message.channelId,
                messageId: message.id,
                userId: message.author.id,
                content,
                createdAt: message.createdAt,
            },
        });
        return true;
    } catch (error) {
        if (isUniqueConstraintError(error)) return false;
        throw error;
    }
};

const buildAchievementAcquiredContainer = (input: {
    userId: string;
    achievementText: string;
}) =>
    baseContainer(0xf59e0b)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    `## ${ACHIEVEMENT_ANNOUNCEMENT}`,
                    `<@${input.userId}>`,
                    "",
                    `\"${normalizeMessageContent(input.achievementText, 280)}\"`,
                    "",
                    "You showed up for your future self. Keep going.",
                ].join("\n")
            )
        )
        .addMediaGalleryComponents(
            buildMediaGallery([DREAMER_VIBE_MEDIA[0], DREAMER_VIBE_MEDIA[2]])
        );

export const processDreamersCompanionMessage = async (message: Message) => {
    if (!isDreamersCompanionRuntimeEnabled()) return;
    const expectedRuntimeClientId = getDreamersCompanionClientGate().activeClientId;
    const eventClientId = normalizeGateValue(message.client.user?.id ?? null);
    if (
        expectedRuntimeClientId &&
        eventClientId &&
        expectedRuntimeClientId !== eventClientId
    ) {
        return;
    }
    if (message.author.bot) return;
    if (!message.guildId) return;
    if (message.guildId !== DREAMERS_SECRET_GUILD_ID) return;
    if (message.channel.isDMBased()) return;

    const config = await getDreamersCompanionConfig(message.guildId);
    if (!config || !config.enabled) return;

    const normalizedContent = normalizeMessageContent(message.content ?? "");

    if (
        config.talkOutLoudChannelId &&
        message.channelId === config.talkOutLoudChannelId &&
        normalizedContent.length
    ) {
        await storePromiseFromMessage(message, normalizedContent);
        return;
    }

    if (
        config.achievementsChannelId &&
        message.channelId === config.achievementsChannelId &&
        normalizedContent.length
    ) {
        const inserted = await storeAchievementFromMessage(
            message,
            normalizedContent
        );
        if (inserted) {
            await message.channel.send({
                components: [
                    buildAchievementAcquiredContainer({
                        userId: message.author.id,
                        achievementText: normalizedContent,
                    }),
                ],
                flags: "IsComponentsV2",
                allowedMentions: {
                    users: [message.author.id],
                },
            });
        }
        return;
    }

    if (
        config.dreamsChannelId &&
        message.channelId === config.dreamsChannelId &&
        normalizedContent.length
    ) {
        await storeDreamFromMessage(message, normalizedContent);
    }
};

export const buildPromiseReminderContainer = (input: {
    checkId: string;
    stageHours: number;
    promiseText: string;
    disabled?: boolean;
    status?: "YES" | "NO" | "PENDING";
    reason?: string | null;
    snoozedUntil?: Date | null;
}) => {
    const status = input.status ?? "PENDING";
    const disabled = Boolean(input.disabled);
    const accent =
        status === "YES" ? 0x16a34a : status === "NO" ? 0xdc2626 : 0x5865f2;

    const lines = [
        `## Reminder (${input.stageHours}h checkpoint)`,
        `\"${normalizeMessageContent(input.promiseText, 260)}\"`,
        "",
        "How did it go?",
    ];

    if (status === "YES") {
        lines.push("", "You marked it as done. Nice work.");
    }
    if (status === "NO") {
        lines.push("", "You marked it as not done.");
        lines.push(...formatPromiseNoResponseDetails(input.reason));
    }
    if (status === "PENDING" && input.snoozedUntil) {
        lines.push("", `Snoozed until: **${formatDate(input.snoozedUntil)}**`);
    }
    if (status === "PENDING") {
        lines.push("", "Use Yes, No, or Snooze.");
    }

    const responseRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(`${DREAMER_PROMISE_YES_PREFIX}${input.checkId}`)
            .setLabel("Yes")
            .setStyle(ButtonStyle.Success)
            .setDisabled(disabled || status !== "PENDING"),
        new ButtonBuilder()
            .setCustomId(`${DREAMER_PROMISE_NO_PREFIX}${input.checkId}`)
            .setLabel("No")
            .setStyle(ButtonStyle.Danger)
            .setDisabled(disabled || status !== "PENDING")
    );

    const container = baseContainer(accent)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(lines.join("\n"))
        )
        .addSeparatorComponents((sep) => sep.setSpacing(1))
        .addActionRowComponents(responseRow);

    if (status === "PENDING") {
        container.addActionRowComponents(
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                ...PROMISE_SNOOZE_PRESET_MINUTES.map((minutes) =>
                    new ButtonBuilder()
                        .setCustomId(
                            `${DREAMER_PROMISE_SNOOZE_PREFIX}${input.checkId}:${minutes}`
                        )
                        .setLabel(`Snooze ${formatSnoozeLabel(minutes)}`)
                        .setStyle(ButtonStyle.Secondary)
                        .setDisabled(disabled)
                ),
                new ButtonBuilder()
                    .setCustomId(
                        `${DREAMER_PROMISE_SNOOZE_CUSTOM_PREFIX}${input.checkId}`
                    )
                    .setLabel("Custom")
                    .setStyle(ButtonStyle.Primary)
                    .setDisabled(disabled)
            )
        );
    }

    return container;
};

export const buildPromiseReasonModal = (checkId: string) => {
    const modal = new ModalBuilder()
        .setCustomId(`${DREAMER_PROMISE_REASON_MODAL_PREFIX}${checkId}`)
        .setTitle("Quick Recovery Plan");

    const reasonInput = new TextInputBuilder()
        .setCustomId(PROMISE_NO_REASON_FIELD_ID)
        .setLabel("What got in the way?")
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(500)
        .setPlaceholder("Be honest and short.");

    const retryInput = new TextInputBuilder()
        .setCustomId(PROMISE_NO_RETRY_FIELD_ID)
        .setLabel("When will you try again?")
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(120)
        .setPlaceholder("Example: Tonight at 9pm");

    const fallbackInput = new TextInputBuilder()
        .setCustomId(PROMISE_NO_FALLBACK_FIELD_ID)
        .setLabel("What's one smaller step you'll do?")
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(300)
        .setPlaceholder("Example: Edit just the first 30 seconds.");

    modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(reasonInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(retryInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(fallbackInput)
    );

    return modal;
};

export const buildPromiseSnoozeModal = (checkId: string) => {
    const modal = new ModalBuilder()
        .setCustomId(`${DREAMER_PROMISE_SNOOZE_MODAL_PREFIX}${checkId}`)
        .setTitle("Snooze Reminder");

    const durationInput = new TextInputBuilder()
        .setCustomId("duration")
        .setLabel("Snooze duration")
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(16)
        .setPlaceholder("Examples: 30, 45m, 2h");

    modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(durationInput)
    );

    return modal;
};

export const buildPromiseSnoozedContainer = (input: {
    stageHours: number;
    promiseText: string;
    snoozedUntil: Date;
    snoozeMinutes: number;
}) =>
    baseContainer(0x2563eb).addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            [
                `## Reminder (${input.stageHours}h checkpoint)`,
                `\"${normalizeMessageContent(input.promiseText, 260)}\"`,
                "",
                `Snoozed for **${formatSnoozeLabel(input.snoozeMinutes)}**.`,
                `I'll check in again around **${formatDate(input.snoozedUntil)}**.`,
            ].join("\n")
        )
    );

const setTrackedReminderToSnoozed = async (input: {
    check: PromiseCheckWithPromise;
    snoozedUntil: Date;
    snoozeMinutes: number;
    skipMessageId?: string | null;
}) => {
    const messageId = input.check.reminderMessageId;
    if (!messageId || (input.skipMessageId && messageId === input.skipMessageId)) {
        return;
    }

    const channel = await resolveTextChannel(input.check.promise.channelId);
    if (!channel) return;

    const trackedMessage = await channel.messages.fetch(messageId).catch(() => null);
    if (!trackedMessage) return;

    await trackedMessage
        .edit({
            components: [
                buildPromiseSnoozedContainer({
                    stageHours: input.check.stageHours,
                    promiseText: input.check.promise.promiseText,
                    snoozedUntil: input.snoozedUntil,
                    snoozeMinutes: input.snoozeMinutes,
                }),
            ],
            flags: "IsComponentsV2",
        })
        .catch(() => null);
};

const sendPromiseReminderDirectMessage = async (check: PromiseCheckWithPromise) => {
    const recipient = await resolveDmRecipient(check.promise.userId);
    if (!recipient) return;

    await recipient
        .send({
            components: [
                buildPromiseReminderContainer({
                    checkId: check.id,
                    stageHours: check.stageHours,
                    promiseText: check.promise.promiseText,
                }),
            ],
            flags: "IsComponentsV2",
            allowedMentions: { parse: [] },
        })
        .catch(() => null);
};

const sendDuePromiseReminders = async () => {
    const dueChecks = await Prisma.dreamCompanionPromiseCheck.findMany({
        where: {
            sentAt: null,
            status: "PENDING",
            promise: {
                guildId: DREAMERS_SECRET_GUILD_ID,
            },
            dueAt: {
                lte: new Date(),
            },
        },
        include: {
            promise: true,
        },
        orderBy: {
            dueAt: "asc",
        },
        take: 30,
    });

    for (const check of dueChecks) {
        const config = await getDreamersCompanionConfig(check.promise.guildId);
        if (!config || !config.enabled || !config.talkOutLoudChannelId) {
            await Prisma.dreamCompanionPromiseCheck.update({
                where: { id: check.id },
                data: {
                    sentAt: new Date(),
                },
            });
            continue;
        }

        const channel = await resolveTextChannel(config.talkOutLoudChannelId);
        if (!channel) continue;

        try {
            const reminderMessage = await channel.send({
                components: [
                    buildPromiseReminderContainer({
                        checkId: check.id,
                        stageHours: check.stageHours,
                        promiseText: check.promise.promiseText,
                    }),
                ],
                flags: "IsComponentsV2",
                allowedMentions: { parse: [] },
            });

            const snoozeMinutes = readSnoozeMeta(check.responseReason);
            const nextDueAt = snoozeMinutes
                ? new Date(Date.now() + snoozeMinutes * 60 * 1000)
                : null;
            await Prisma.dreamCompanionPromiseCheck.update({
                where: { id: check.id },
                data: {
                    dueAt: nextDueAt ?? check.dueAt,
                    sentAt: nextDueAt ? null : new Date(),
                    reminderMessageId: reminderMessage.id,
                },
            });

            await sendPromiseReminderDirectMessage(check);
        } catch (error) {
            console.error("Failed to deliver dream companion reminder:", error);
        }
    }
};

const buildTomorrowPromptContainer = (promptId: string) =>
    baseContainer(0x5b7fff)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    "## Tomorrow",
                    `\"${TOMORROW_PROMPT_TEXT}\"`,
                    "",
                    "Pick one clear focus for tomorrow.",
                    "Add your first move, your time window, and a backup move.",
                    "",
                    "You'll preview everything before you confirm it.",
                ].join("\n")
            )
        )
        .addSeparatorComponents((sep) => sep.setSpacing(1))
        .addActionRowComponents(
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(`${DREAMER_TOMORROW_OPEN_PREFIX}${promptId}`)
                    .setLabel("Submit Plan")
                    .setStyle(ButtonStyle.Primary)
            )
        );

const ensureTomorrowPromptForConfig = async (config: {
    guildId: string;
    tomorrowChannelId: string | null;
}) => {
    if (!config.tomorrowChannelId) return;

    const promptDateKey = dateKeyUtc();
    const existing = await Prisma.dreamCompanionTomorrowPrompt.findUnique({
        where: {
            guildId_promptDateKey: {
                guildId: config.guildId,
                promptDateKey,
            },
        },
    });
    if (existing) return;

    let prompt = await Prisma.dreamCompanionTomorrowPrompt
        .create({
            data: {
                guildId: config.guildId,
                channelId: config.tomorrowChannelId,
                messageId: "pending",
                promptDateKey,
            },
        })
        .catch((error) => {
            if (isUniqueConstraintError(error)) return null;
            throw error;
        });

    if (!prompt) return;

    const channel = await resolveTextChannel(config.tomorrowChannelId);
    if (!channel) {
        await Prisma.dreamCompanionTomorrowPrompt
            .delete({ where: { id: prompt.id } })
            .catch(() => null);
        return;
    }

    try {
        const sent = await channel.send({
            components: [buildTomorrowPromptContainer(prompt.id)],
            flags: "IsComponentsV2",
            allowedMentions: { parse: [] },
        });

        prompt = await Prisma.dreamCompanionTomorrowPrompt.update({
            where: { id: prompt.id },
            data: {
                messageId: sent.id,
            },
        });

        return prompt;
    } catch (error) {
        console.error("Failed to send daily tomorrow prompt:", error);
        await Prisma.dreamCompanionTomorrowPrompt
            .delete({ where: { id: prompt.id } })
            .catch(() => null);
    }
};

const sendTomorrowPrompts = async () => {
    const configs = await Prisma.dreamCompanionConfig.findMany({
        where: {
            enabled: true,
            guildId: DREAMERS_SECRET_GUILD_ID,
            tomorrowChannelId: {
                not: null,
            },
        },
        select: {
            guildId: true,
            tomorrowChannelId: true,
        },
    });

    for (const config of configs) {
        await ensureTomorrowPromptForConfig(config);
    }
};

const trimDraftStore = () => {
    const now = Date.now();
    for (const [draftId, draft] of tomorrowDrafts.entries()) {
        if (now - draft.updatedAt > DRAFT_TTL_MS) {
            tomorrowDrafts.delete(draftId);
        }
    }
};

export const getTomorrowPromptById = async (promptId: string) =>
    Prisma.dreamCompanionTomorrowPrompt.findUnique({ where: { id: promptId } });

export const buildTomorrowPlanModal = (input: {
    customId: string;
    value?: string;
}) => {
    const existing = parseTomorrowPlanFields(input.value);
    const modal = new ModalBuilder()
        .setCustomId(input.customId)
        .setTitle("Tomorrow Planner");

    const goalInput = new TextInputBuilder()
        .setCustomId(TOMORROW_GOAL_FIELD_ID)
        .setLabel("What's your main focus tomorrow?")
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(180)
        .setPlaceholder("Example: Finish editing this video");
    const firstStepInput = new TextInputBuilder()
        .setCustomId(TOMORROW_FIRST_STEP_FIELD_ID)
        .setLabel("What's the first move?")
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(260)
        .setPlaceholder("Example: Trim intro + arrange timeline");
    const timeBlockInput = new TextInputBuilder()
        .setCustomId(TOMORROW_TIME_BLOCK_FIELD_ID)
        .setLabel("When will you do it?")
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(140)
        .setPlaceholder("Example: 7:30 PM - 9:00 PM");
    const backupInput = new TextInputBuilder()
        .setCustomId(TOMORROW_BACKUP_FIELD_ID)
        .setLabel("If plans shift, what's your backup move?")
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(240)
        .setPlaceholder("Example: 20 minutes before bed, rough cut only.");

    if (existing.goal) goalInput.setValue(existing.goal.slice(0, 180));
    if (existing.firstStep) firstStepInput.setValue(existing.firstStep.slice(0, 260));
    if (existing.timeBlock) timeBlockInput.setValue(existing.timeBlock.slice(0, 140));
    if (existing.backup) backupInput.setValue(existing.backup.slice(0, 240));

    modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(goalInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(firstStepInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(timeBlockInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(backupInput)
    );

    return modal;
};

export const readTomorrowPlanFieldsFromModal = (
    interaction: ModalSubmitInteraction
) => {
    const goal = normalizeMessageContent(
        readModalTextInput(interaction, TOMORROW_GOAL_FIELD_ID),
        180
    );
    const firstStep = normalizeMessageContent(
        readModalTextInput(interaction, TOMORROW_FIRST_STEP_FIELD_ID),
        260
    );
    const timeBlock = normalizeMessageContent(
        readModalTextInput(interaction, TOMORROW_TIME_BLOCK_FIELD_ID),
        140
    );
    const backup = normalizeMessageContent(
        readModalTextInput(interaction, TOMORROW_BACKUP_FIELD_ID),
        240
    );
    return {
        goal,
        firstStep,
        timeBlock,
        backup,
    };
};

export const createTomorrowPlanDraft = (input: {
    promptId: string;
    guildId: string;
    channelId: string;
    userId: string;
    content: string;
}) => {
    trimDraftStore();
    const now = Date.now();
    const draft: TomorrowPlanDraft = {
        id: randomUUID(),
        promptId: input.promptId,
        guildId: input.guildId,
        channelId: input.channelId,
        userId: input.userId,
        content: normalizeDraftContent(input.content),
        createdAt: now,
        updatedAt: now,
    };
    tomorrowDrafts.set(draft.id, draft);
    return draft;
};

export const getTomorrowPlanDraft = (draftId: string) => {
    trimDraftStore();
    return tomorrowDrafts.get(draftId) ?? null;
};

export const updateTomorrowPlanDraft = (draftId: string, content: string) => {
    trimDraftStore();
    const existing = tomorrowDrafts.get(draftId);
    if (!existing) return null;

    const updated: TomorrowPlanDraft = {
        ...existing,
        content: normalizeDraftContent(content),
        updatedAt: Date.now(),
    };

    tomorrowDrafts.set(draftId, updated);
    return updated;
};

export const deleteTomorrowPlanDraft = (draftId: string) => {
    tomorrowDrafts.delete(draftId);
};

export const buildTomorrowDraftContainer = (
    draft: TomorrowPlanDraft,
    mode: TomorrowPreviewMode = "preview"
) => {
    const plan = parseTomorrowPlanFields(draft.content);
    const container = baseContainer(0x5b7fff);

    if (mode === "saved") {
        return container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    "## Tomorrow Plan Confirmed",
                    ...buildTomorrowPlanDisplayLines(plan),
                    "",
                    "You're set. Start with the first move when your time block begins.",
                ].join("\n")
            )
        );
    }

    if (mode === "cancelled") {
        return container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    "## Tomorrow Plan Cancelled",
                    "Never hesitate to continue!",
                ].join("\n")
            )
        );
    }

    if (mode === "confirm-cancel") {
        return container
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "## Cancel Tomorrow Plan?",
                        "Never hesitate to continue!",
                        "",
                        "You can go back and keep editing, or cancel this draft.",
                    ].join("\n")
                )
            )
            .addSeparatorComponents((sep) => sep.setSpacing(1))
            .addActionRowComponents(
                new ActionRowBuilder<ButtonBuilder>().addComponents(
                    new ButtonBuilder()
                        .setCustomId(`${DREAMER_TOMORROW_BACK_PREFIX}${draft.id}`)
                        .setLabel("Go back")
                        .setStyle(ButtonStyle.Secondary),
                    new ButtonBuilder()
                        .setCustomId(
                            `${DREAMER_TOMORROW_CANCEL_FINAL_PREFIX}${draft.id}`
                        )
                        .setLabel("Cancel")
                        .setStyle(ButtonStyle.Danger)
                )
            );
    }

    return container
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    "## Tomorrow Plan Preview",
                    ...buildTomorrowPlanDisplayLines(plan),
                    "",
                    "If this feels too heavy, edit it and make the first move smaller.",
                ].join("\n")
            )
        )
        .addSeparatorComponents((sep) => sep.setSpacing(1))
        .addActionRowComponents(
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(`${DREAMER_TOMORROW_CONFIRM_PREFIX}${draft.id}`)
                    .setLabel("Confirm")
                    .setStyle(ButtonStyle.Success),
                new ButtonBuilder()
                    .setCustomId(`${DREAMER_TOMORROW_EDIT_PREFIX}${draft.id}`)
                    .setLabel("Edit")
                    .setStyle(ButtonStyle.Primary),
                new ButtonBuilder()
                    .setCustomId(`${DREAMER_TOMORROW_CANCEL_PREFIX}${draft.id}`)
                    .setLabel("Cancel")
                    .setStyle(ButtonStyle.Danger)
            )
        );
};

export const persistTomorrowDraft = async (draft: TomorrowPlanDraft) => {
    const plan = parseTomorrowPlanFields(draft.content);
    const prompt = await Prisma.dreamCompanionTomorrowPrompt.findUnique({
        where: { id: draft.promptId },
    });

    if (!prompt) {
        throw new Error("Tomorrow prompt not found. Wait for the next daily prompt.");
    }

    const saved = await Prisma.dreamCompanionTomorrowPlan.upsert({
        where: {
            guildId_userId_promptDateKey: {
                guildId: draft.guildId,
                userId: draft.userId,
                promptDateKey: prompt.promptDateKey,
            },
        },
        update: {
            content: draft.content,
            channelId: draft.channelId,
        },
        create: {
            guildId: draft.guildId,
            channelId: draft.channelId,
            userId: draft.userId,
            promptDateKey: prompt.promptDateKey,
            content: draft.content,
        },
    });

    const channel = await resolveTextChannel(draft.channelId);
    if (channel) {
        await channel
            .send({
                components: [
                    baseContainer(0x22c55e).addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(
                            [
                                "## Tomorrow Plan",
                                `<@${draft.userId}>`,
                                ...buildTomorrowPlanDisplayLines(plan),
                                "",
                                "Rooting for you. Start with the first move.",
                            ].join("\n")
                        )
                    ),
                ],
                flags: "IsComponentsV2",
                allowedMentions: {
                    users: [draft.userId],
                },
            })
            .catch(() => null);
    }

    deleteTomorrowPlanDraft(draft.id);
    return saved;
};

export const fetchPromiseCheck = async (checkId: string) =>
    Prisma.dreamCompanionPromiseCheck.findUnique({
        where: { id: checkId },
        include: {
            promise: true,
        },
    });

export const snoozePromiseCheck = async (input: {
    checkId: string;
    snoozeMinutes: number;
    skipMessageId?: string | null;
}) => {
    const existing = await fetchPromiseCheck(input.checkId);
    if (!existing) {
        throw new Error("Reminder check not found.");
    }
    if (existing.status !== "PENDING") {
        throw new Error("This reminder was already answered.");
    }

    const snoozeMinutes = normalizeSnoozeMinutes(input.snoozeMinutes);
    if (!snoozeMinutes) {
        throw new Error(
            `Snooze duration must be between ${PROMISE_SNOOZE_MIN_MINUTES} minutes and ${PROMISE_SNOOZE_MAX_MINUTES} minutes.`
        );
    }

    const snoozedUntil = new Date(Date.now() + snoozeMinutes * 60 * 1000);
    await setTrackedReminderToSnoozed({
        check: existing,
        snoozedUntil,
        snoozeMinutes,
        skipMessageId: input.skipMessageId,
    });

    const updated = await Prisma.dreamCompanionPromiseCheck.update({
        where: { id: existing.id },
        data: {
            dueAt: snoozedUntil,
            sentAt: null,
            reminderMessageId: null,
            responseReason: encodeSnoozeMeta(snoozeMinutes),
        },
        include: {
            promise: true,
        },
    });

    return {
        updated,
        snoozedUntil,
        snoozeMinutes,
    };
};

export const answerPromiseCheck = async (input: {
    checkId: string;
    status: "YES" | "NO";
    reason?: string | null;
}) => {
    const existing = await fetchPromiseCheck(input.checkId);
    if (!existing) {
        throw new Error("Reminder check not found.");
    }
    if (existing.status !== "PENDING") {
        return existing;
    }

    const updated = await Prisma.dreamCompanionPromiseCheck.update({
        where: { id: existing.id },
        data: {
            status: input.status,
            responseAt: new Date(),
            responseReason:
                input.status === "NO"
                    ? normalizeMultilineMessageContent(input.reason ?? "", 1_200)
                    : null,
        },
        include: {
            promise: true,
        },
    });

    if (updated.reminderMessageId) {
        const channel = await resolveTextChannel(updated.promise.channelId);
        if (channel) {
            const message = await channel.messages
                .fetch(updated.reminderMessageId)
                .catch(() => null);
            if (message) {
                await message
                    .edit({
                        components: [
                            buildPromiseReminderContainer({
                                checkId: updated.id,
                                stageHours: updated.stageHours,
                                promiseText: updated.promise.promiseText,
                                status: updated.status,
                                reason: updated.responseReason,
                                disabled: true,
                            }),
                        ],
                        flags: "IsComponentsV2",
                    })
                    .catch(() => null);
            }
        }
    }

    return updated;
};

export const buildPromiseAnsweredContainer = (input: {
    stageHours: number;
    promiseText: string;
    status: "YES" | "NO";
    reason?: string | null;
}) =>
    baseContainer(input.status === "YES" ? 0x16a34a : 0xdc2626).addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            [
                `## Reminder (${input.stageHours}h checkpoint)`,
                `\"${normalizeMessageContent(input.promiseText, 260)}\"`,
                "",
                input.status === "YES"
                    ? "Logged as done. Keep that momentum."
                    : "Logged as not done. Honest check-ins still count.",
                ...(input.status === "NO"
                    ? formatPromiseNoResponseDetails(input.reason)
                    : []),
            ]
                .filter(Boolean)
                .join("\n")
        )
    );

export const buildPromiseReasonSavedContainer = (reason: string) => {
    const details = formatPromiseNoResponseDetails(reason, 180);
    return baseContainer(0xdc2626).addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            [
                "## Thanks for being real",
                "Not done is okay. What matters is the comeback.",
                "",
                ...details,
            ].join("\n")
        )
    );
};

export const buildTomorrowSavedContainer = (draft: TomorrowPlanDraft) =>
    buildTomorrowDraftContainer(draft, "saved");

export const buildTomorrowCancelledContainer = (draft: TomorrowPlanDraft) =>
    buildTomorrowDraftContainer(draft, "cancelled");

export const buildTomorrowCancelConfirmContainer = (draft: TomorrowPlanDraft) =>
    buildTomorrowDraftContainer(draft, "confirm-cancel");

export const buildTomorrowPreviewContainer = (draft: TomorrowPlanDraft) =>
    buildTomorrowDraftContainer(draft, "preview");

export const buildWhoAmIPageContainer = (input: {
    title: string;
    body: string;
    footer: string;
    prevId: string;
    nextId: string;
    disableNav?: boolean;
    accentColor?: number;
    mediaItems?: DreamersMediaItem[];
}) => {
    const container = baseContainer(input.accentColor ?? 0x5b7fff).addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            [
                `## ${input.title}`,
                input.body,
                "",
                input.footer,
            ]
                .filter(Boolean)
                .join("\n")
        )
    );

    if (input.mediaItems?.length) {
        container.addMediaGalleryComponents(buildMediaGallery(input.mediaItems));
    }

    return container
        .addSeparatorComponents((sep) => sep.setSpacing(1))
        .addActionRowComponents(
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(input.prevId)
                    .setLabel("Previous")
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(Boolean(input.disableNav)),
                new ButtonBuilder()
                    .setCustomId(input.nextId)
                    .setLabel("Next")
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(Boolean(input.disableNav))
            )
        );
};

export const fetchWhoAmIData = async (
    guildId: string,
    userId: string
): Promise<WhoAmIPageData[]> => {
    const [
        achievements,
        dreams,
        achievementCount,
        dreamCount,
        promiseCount,
        totalCheckCount,
        answeredCheckCount,
        pendingCheckCount,
        yesCount,
        noCount,
        yesChecks,
        noChecks,
    ] =
        await Promise.all([
            Prisma.dreamCompanionAchievement.findMany({
                where: { guildId, userId },
                orderBy: { createdAt: "desc" },
                take: 50,
            }),
            Prisma.dreamCompanionDream.findMany({
                where: { guildId, userId },
                orderBy: { createdAt: "desc" },
                take: 50,
            }),
            Prisma.dreamCompanionAchievement.count({
                where: { guildId, userId },
            }),
            Prisma.dreamCompanionDream.count({
                where: { guildId, userId },
            }),
            Prisma.dreamCompanionPromise.count({
                where: { guildId, userId },
            }),
            Prisma.dreamCompanionPromiseCheck.count({
                where: {
                    promise: {
                        guildId,
                        userId,
                    },
                },
            }),
            Prisma.dreamCompanionPromiseCheck.count({
                where: {
                    status: { in: ["YES", "NO"] },
                    promise: {
                        guildId,
                        userId,
                    },
                },
            }),
            Prisma.dreamCompanionPromiseCheck.count({
                where: {
                    status: "PENDING",
                    promise: {
                        guildId,
                        userId,
                    },
                },
            }),
            Prisma.dreamCompanionPromiseCheck.count({
                where: {
                    status: "YES",
                    promise: {
                        guildId,
                        userId,
                    },
                },
            }),
            Prisma.dreamCompanionPromiseCheck.count({
                where: {
                    status: "NO",
                    promise: {
                        guildId,
                        userId,
                    },
                },
            }),
            Prisma.dreamCompanionPromiseCheck.findMany({
                where: {
                    status: "YES",
                    promise: {
                        guildId,
                        userId,
                    },
                },
                include: {
                    promise: true,
                },
                orderBy: { responseAt: "desc" },
                take: 50,
            }),
            Prisma.dreamCompanionPromiseCheck.findMany({
                where: {
                    status: "NO",
                    promise: {
                        guildId,
                        userId,
                    },
                },
                include: {
                    promise: true,
                },
                orderBy: { responseAt: "desc" },
                take: 50,
            }),
        ]);
    const responseRate = totalCheckCount
        ? Math.round((answeredCheckCount / totalCheckCount) * 100)
        : 0;
    const completionRate = answeredCheckCount
        ? Math.round((yesCount / answeredCheckCount) * 100)
        : 0;
    const honestyRate = answeredCheckCount
        ? Math.round((noCount / answeredCheckCount) * 100)
        : 0;

    const latestYesByPromise = new Map<string, Date>();
    for (const entry of yesChecks) {
        if (!entry.responseAt) continue;
        const previous = latestYesByPromise.get(entry.promiseId);
        if (!previous || previous.getTime() < entry.responseAt.getTime()) {
            latestYesByPromise.set(entry.promiseId, entry.responseAt);
        }
    }
    const recoveredPromises = new Set<string>();
    for (const miss of noChecks) {
        if (!miss.responseAt) continue;
        const recovery = latestYesByPromise.get(miss.promiseId);
        if (recovery && recovery.getTime() > miss.responseAt.getTime()) {
            recoveredPromises.add(miss.promiseId);
        }
    }
    const recentRecoveryCount = recoveredPromises.size;

    const achievementLines = achievements.length
        ? achievements
              .slice(0, 12)
              .map(
                  (entry, index) =>
                      `${ACHIEVEMENT_STAR_EMOJI} **Achievement ${index + 1}**\n` +
                      `\"${normalizeMessageContent(entry.content, 110)}\"\n` +
                      `*${formatDate(entry.createdAt)}*`
              )
              .join("\n\n")
        : `${ACHIEVEMENT_STAR_EMOJI} No achievements logged yet. Start with one tiny win today.`;

    const yesLines = yesCount
        ? yesChecks
              .slice(0, 12)
              .map(
                  (entry, index) =>
                      `✅ **Completed ${index + 1}**\n` +
                      `\"${normalizeMessageContent(entry.promise.promiseText, 96)}\"\n` +
                      `You checked in at **${entry.stageHours}h** • ${formatDate(entry.responseAt)}`
              )
              .join("\n\n")
        : "✅ No completed check-ins yet. Your first yes is one promise away.";

    const noLines = noCount
        ? noChecks
              .slice(0, 12)
              .map((entry, index) => {
                  const details = formatPromiseNoResponseDetails(
                      entry.responseReason,
                      120
                  );
                  const reason = details.length ? `\n${details.join("\n")}` : "";
                  return (
                      `🟥 **Honest Miss ${index + 1}**\n` +
                      `\"${normalizeMessageContent(entry.promise.promiseText, 80)}\"\n` +
                      `Check-in at **${entry.stageHours}h**${reason}`
                  );
              })
              .join("\n\n")
        : "🟥 No honest misses logged. If one comes, honesty still counts as growth.";

    const dreamLines = dreams.length
        ? dreams
              .slice(0, 12)
              .map(
                  (entry, index) =>
                      `🌙 **Dream ${index + 1}**\n` +
                      `\"${normalizeMessageContent(entry.content, 120)}\"\n` +
                      `*${formatDate(entry.createdAt)}*`
              )
              .join("\n\n")
        : "🌙 No dreams logged yet. Drop your next dream in the dream channel.";
    const momentumGuidance =
        pendingCheckCount > 0
            ? "You have pending check-ins waiting. Close one tonight to keep the chain alive."
            : completionRate < 40
              ? "Your goals are probably too big right now. Shrink the next promise until starting feels easy."
              : completionRate < 70
                ? "You're building consistency. Keep promises small and start on time."
                : "You're showing strong follow-through. Keep the rhythm going.";

    const pages: WhoAmIPageData[] = [
        {
            title: "A Dreamer's Companion",
            accentColor: 0x5b7fff,
            mediaItems: [DREAMER_VIBE_MEDIA[0], DREAMER_VIBE_MEDIA[1]],
            body: [
                "You are becoming the person you promised yourself to be.",
                "",
                `Promises tracked: **${promiseCount}**`,
                `Achievements unlocked: **${achievementCount}**`,
                `Completed check-ins: **${yesCount}**`,
                `Honest misses: **${noCount}**`,
                `Dreams captured: **${dreamCount}**`,
                "",
                "Every yes builds discipline. Every honest no builds character.",
            ].join("\n"),
        },
        {
            title: "Momentum Snapshot",
            accentColor: 0x14b8a6,
            mediaItems: [DREAMER_VIBE_MEDIA[1], DREAMER_VIBE_MEDIA[2]],
            body: [
                "Here's what your momentum looks like right now:",
                "",
                `Check-ins answered: **${answeredCheckCount}/${totalCheckCount}** (${responseRate}%)`,
                `Done check-ins: **${yesCount}** (${completionRate}% of answered)`,
                `Honest misses: **${noCount}** (${honestyRate}% of answered)`,
                `Pending check-ins: **${pendingCheckCount}**`,
                `Recent comebacks after a miss: **${recentRecoveryCount}**`,
                "",
                momentumGuidance,
            ].join("\n"),
        },
        {
            title: "Achievement Archive",
            accentColor: 0xf59e0b,
            mediaItems: [DREAMER_VIBE_MEDIA[0]],
            body: achievementLines,
        },
        {
            title: "Done List (Yes)",
            accentColor: 0x16a34a,
            mediaItems: [DREAMER_VIBE_MEDIA[2]],
            body: yesLines,
        },
        {
            title: "Honesty Log (No)",
            accentColor: 0xdc2626,
            mediaItems: [DREAMER_VIBE_MEDIA[1]],
            body: noLines,
        },
        {
            title: "Dream Archive",
            accentColor: 0x8b5cf6,
            mediaItems: [DREAMER_VIBE_MEDIA[2]],
            body: dreamLines,
        },
    ];

    return pages;
};

const trimWhoAmISessions = () => {
    const now = Date.now();
    for (const [sessionId, session] of whoAmISessions.entries()) {
        if (session.expiresAt <= now) {
            whoAmISessions.delete(sessionId);
        }
    }
};

const parsePromiseButton = (customId: string) => {
    if (customId.startsWith(DREAMER_PROMISE_YES_PREFIX)) {
        return {
            type: "yes" as const,
            checkId: customId.slice(DREAMER_PROMISE_YES_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_PROMISE_NO_PREFIX)) {
        return {
            type: "no" as const,
            checkId: customId.slice(DREAMER_PROMISE_NO_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_PROMISE_SNOOZE_CUSTOM_PREFIX)) {
        return {
            type: "snooze_custom" as const,
            checkId: customId.slice(DREAMER_PROMISE_SNOOZE_CUSTOM_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_PROMISE_SNOOZE_PREFIX)) {
        const payload = customId.slice(DREAMER_PROMISE_SNOOZE_PREFIX.length);
        const [checkId, minutesValue] = payload.split(":");
        if (!checkId || !minutesValue) return null;
        const parsed = normalizeSnoozeMinutes(Number(minutesValue));
        if (!parsed) return null;
        return {
            type: "snooze" as const,
            checkId,
            minutes: parsed,
        };
    }
    return null;
};

const parseTomorrowButton = (customId: string) => {
    if (customId.startsWith(DREAMER_TOMORROW_OPEN_PREFIX)) {
        return {
            type: "open" as const,
            value: customId.slice(DREAMER_TOMORROW_OPEN_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_TOMORROW_CONFIRM_PREFIX)) {
        return {
            type: "confirm" as const,
            value: customId.slice(DREAMER_TOMORROW_CONFIRM_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_TOMORROW_EDIT_PREFIX)) {
        return {
            type: "edit" as const,
            value: customId.slice(DREAMER_TOMORROW_EDIT_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_TOMORROW_CANCEL_PREFIX)) {
        return {
            type: "cancel" as const,
            value: customId.slice(DREAMER_TOMORROW_CANCEL_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_TOMORROW_BACK_PREFIX)) {
        return {
            type: "back" as const,
            value: customId.slice(DREAMER_TOMORROW_BACK_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_TOMORROW_CANCEL_FINAL_PREFIX)) {
        return {
            type: "cancel_final" as const,
            value: customId.slice(DREAMER_TOMORROW_CANCEL_FINAL_PREFIX.length),
        };
    }
    return null;
};

const parseTomorrowModal = (customId: string) => {
    if (customId.startsWith(DREAMER_TOMORROW_MODAL_PREFIX)) {
        return {
            type: "create" as const,
            value: customId.slice(DREAMER_TOMORROW_MODAL_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_TOMORROW_EDIT_MODAL_PREFIX)) {
        return {
            type: "edit" as const,
            value: customId.slice(DREAMER_TOMORROW_EDIT_MODAL_PREFIX.length),
        };
    }
    return null;
};

const parseWhoAmIButton = (customId: string) => {
    if (customId.startsWith(DREAMER_WHOAMI_PREV_PREFIX)) {
        return {
            type: "prev" as const,
            sessionId: customId.slice(DREAMER_WHOAMI_PREV_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_WHOAMI_NEXT_PREFIX)) {
        return {
            type: "next" as const,
            sessionId: customId.slice(DREAMER_WHOAMI_NEXT_PREFIX.length),
        };
    }
    return null;
};

const buildWhoAmISessionContainer = (session: WhoAmISession) => {
    const page = session.pages[session.pageIndex];
    return buildWhoAmIPageContainer({
        title: page.title,
        body: page.body,
        footer: `Page ${session.pageIndex + 1} of ${session.pages.length}`,
        prevId: `${DREAMER_WHOAMI_PREV_PREFIX}${session.id}`,
        nextId: `${DREAMER_WHOAMI_NEXT_PREFIX}${session.id}`,
        accentColor: page.accentColor,
        mediaItems: page.mediaItems,
    });
};

const handleDreamersWhoAmICommand = async (
    interaction: ChatInputCommandInteraction
) => {
    if (interaction.commandName !== "whoami") return false;
    if (!interaction.guildId || interaction.guildId !== DREAMERS_SECRET_GUILD_ID) {
        await interaction.reply({
            content: "This command can only be used in the secret guild.",
            flags: ["Ephemeral"],
        });
        return true;
    }

    if (!isDreamersCompanionRuntimeEnabled()) {
        await interaction.reply({
            content: "A Dreamer's Companion is offline right now.",
            flags: ["Ephemeral"],
        });
        return true;
    }

    const config = await getDreamersCompanionConfig(interaction.guildId);
    if (!config?.enabled) {
        await interaction.reply({
            content: "A Dreamer's Companion is not enabled for this guild yet.",
            flags: ["Ephemeral"],
        });
        return true;
    }

    await interaction.deferReply({ flags: ["Ephemeral"] });
    const pages = await fetchWhoAmIData(interaction.guildId, interaction.user.id);
    if (!pages.length) {
        await interaction.editReply({
            content: "No Dreamer's Companion activity found yet.",
        });
        return true;
    }

    trimWhoAmISessions();
    const session: WhoAmISession = {
        id: randomUUID(),
        guildId: interaction.guildId,
        userId: interaction.user.id,
        pages,
        pageIndex: 0,
        expiresAt: Date.now() + WHOAMI_SESSION_TTL_MS,
    };
    whoAmISessions.set(session.id, session);

    await interaction.editReply({
        components: [buildWhoAmISessionContainer(session)],
        flags: "IsComponentsV2",
    });
    return true;
};

const handleDreamersButtonInteraction = async (interaction: ButtonInteraction) => {
    const whoAmIAction = parseWhoAmIButton(interaction.customId);
    if (whoAmIAction) {
        trimWhoAmISessions();
        const session = whoAmISessions.get(whoAmIAction.sessionId);
        if (!session || session.expiresAt <= Date.now()) {
            whoAmISessions.delete(whoAmIAction.sessionId);
            await interaction.reply({
                content: "This page session expired. Run /whoami again.",
                flags: ["Ephemeral"],
            });
            return true;
        }
        if (session.userId !== interaction.user.id) {
            await interaction.reply({
                content: "Only the original user can control this page.",
                flags: ["Ephemeral"],
            });
            return true;
        }

        session.pageIndex =
            whoAmIAction.type === "next"
                ? (session.pageIndex + 1) % session.pages.length
                : (session.pageIndex - 1 + session.pages.length) % session.pages.length;
        session.expiresAt = Date.now() + WHOAMI_SESSION_TTL_MS;
        whoAmISessions.set(session.id, session);

        await interaction.update({
            components: [buildWhoAmISessionContainer(session)],
            flags: "IsComponentsV2",
        });
        return true;
    }

    const promiseAction = parsePromiseButton(interaction.customId);
    if (promiseAction?.checkId) {
        const check = await fetchPromiseCheck(promiseAction.checkId);
        if (!check) {
            await interaction.reply({
                content: "This reminder could not be found.",
                ...privateInteractionFlags(interaction),
            });
            return true;
        }

        if (check.promise.userId !== interaction.user.id) {
            await interaction.reply({
                content: "Only the promise author can answer this reminder.",
                ...privateInteractionFlags(interaction),
            });
            return true;
        }

        if (check.status !== "PENDING") {
            await interaction.reply({
                content: "This reminder was already answered.",
                ...privateInteractionFlags(interaction),
            });
            return true;
        }

        if (promiseAction.type === "no") {
            await interaction.showModal(buildPromiseReasonModal(check.id));
            return true;
        }

        if (promiseAction.type === "snooze_custom") {
            await interaction.showModal(buildPromiseSnoozeModal(check.id));
            return true;
        }

        if (promiseAction.type === "snooze") {
            const result = await snoozePromiseCheck({
                checkId: check.id,
                snoozeMinutes: promiseAction.minutes,
                skipMessageId: interaction.message?.id ?? null,
            });

            await interaction.update({
                components: [
                    buildPromiseSnoozedContainer({
                        stageHours: result.updated.stageHours,
                        promiseText: result.updated.promise.promiseText,
                        snoozedUntil: result.snoozedUntil,
                        snoozeMinutes: result.snoozeMinutes,
                    }),
                ],
                flags: "IsComponentsV2",
            });
            return true;
        }

        const updated = await answerPromiseCheck({
            checkId: check.id,
            status: "YES",
        });

        await interaction.update({
            components: [
                buildPromiseAnsweredContainer({
                    stageHours: updated.stageHours,
                    promiseText: updated.promise.promiseText,
                    status: "YES",
                }),
            ],
            flags: "IsComponentsV2",
        });
        return true;
    }

    const tomorrowAction = parseTomorrowButton(interaction.customId);
    if (!tomorrowAction?.value) {
        return false;
    }

    if (tomorrowAction.type === "open") {
        const prompt = await getTomorrowPromptById(tomorrowAction.value);
        if (!prompt) {
            await interaction.reply({
                content: "Tomorrow prompt is no longer available.",
                flags: ["Ephemeral"],
            });
            return true;
        }
        if (!interaction.guildId || interaction.guildId !== prompt.guildId) {
            await interaction.reply({
                content: "This prompt belongs to a different guild.",
                flags: ["Ephemeral"],
            });
            return true;
        }
        await interaction.showModal(
            buildTomorrowPlanModal({
                customId: `${DREAMER_TOMORROW_MODAL_PREFIX}${prompt.id}`,
            })
        );
        return true;
    }

    const draft = getTomorrowPlanDraft(tomorrowAction.value);
    if (!draft) {
        await interaction.reply({
            content: "This draft expired. Please submit again.",
            flags: ["Ephemeral"],
        });
        return true;
    }
    if (draft.userId !== interaction.user.id) {
        await interaction.reply({
            content: "Only the draft owner can modify this plan.",
            flags: ["Ephemeral"],
        });
        return true;
    }

    if (tomorrowAction.type === "edit") {
        await interaction.showModal(buildTomorrowEditModalForDraft(interaction, draft));
        return true;
    }
    if (tomorrowAction.type === "cancel") {
        await interaction.update({
            components: [buildTomorrowCancelConfirmContainer(draft)],
            flags: "IsComponentsV2",
        });
        return true;
    }
    if (tomorrowAction.type === "back") {
        await interaction.update({
            components: [buildTomorrowPreviewContainer(draft)],
            flags: "IsComponentsV2",
        });
        return true;
    }
    if (tomorrowAction.type === "cancel_final") {
        deleteTomorrowPlanDraft(draft.id);
        await interaction.update({
            components: [buildTomorrowCancelledContainer(draft)],
            flags: "IsComponentsV2",
        });
        return true;
    }

    await interaction.deferUpdate();
    try {
        await persistTomorrowDraft(draft);
        await interaction.editReply({
            components: [buildTomorrowSavedContainer(draft)],
            flags: "IsComponentsV2",
        });
    } catch (error: any) {
        await interaction.followUp({
            content:
                error?.message ??
                "Unable to save this tomorrow plan. Please try again.",
            flags: ["Ephemeral"],
        });
    }
    return true;
};

const handleDreamersModalInteraction = async (
    interaction: ModalSubmitInteraction
) => {
    if (interaction.customId.startsWith(DREAMER_PROMISE_SNOOZE_MODAL_PREFIX)) {
        const checkId = interaction.customId.slice(
            DREAMER_PROMISE_SNOOZE_MODAL_PREFIX.length
        );
        if (!checkId) return true;

        const check = await fetchPromiseCheck(checkId);
        if (!check) {
            await interaction.reply({
                content: "This reminder could not be found.",
                ...privateInteractionFlags(interaction),
            });
            return true;
        }

        if (check.promise.userId !== interaction.user.id) {
            await interaction.reply({
                content: "Only the promise author can answer this reminder.",
                ...privateInteractionFlags(interaction),
            });
            return true;
        }

        if (check.status !== "PENDING") {
            await interaction.reply({
                content: "This reminder was already answered.",
                ...privateInteractionFlags(interaction),
            });
            return true;
        }

        const durationInput = readModalTextInput(interaction, "duration");
        const snoozeMinutes = parseSnoozeMinutes(durationInput);
        if (!snoozeMinutes) {
            await interaction.reply({
                content: `Invalid snooze duration. Use a value between ${PROMISE_SNOOZE_MIN_MINUTES}m and ${PROMISE_SNOOZE_MAX_MINUTES}m (for example: 30, 45m, 2h).`,
                ...privateInteractionFlags(interaction),
            });
            return true;
        }

        const result = await snoozePromiseCheck({
            checkId,
            snoozeMinutes,
        });

        await interaction.reply({
            components: [
                buildPromiseSnoozedContainer({
                    stageHours: result.updated.stageHours,
                    promiseText: result.updated.promise.promiseText,
                    snoozedUntil: result.snoozedUntil,
                    snoozeMinutes: result.snoozeMinutes,
                }),
            ],
            ...privateInteractionFlags(interaction, true),
        });
        return true;
    }

    if (interaction.customId.startsWith(DREAMER_PROMISE_REASON_MODAL_PREFIX)) {
        const checkId = interaction.customId.slice(
            DREAMER_PROMISE_REASON_MODAL_PREFIX.length
        );
        if (!checkId) return true;

        const check = await fetchPromiseCheck(checkId);
        if (!check) {
            await interaction.reply({
                content: "This reminder could not be found.",
                ...privateInteractionFlags(interaction),
            });
            return true;
        }

        if (check.promise.userId !== interaction.user.id) {
            await interaction.reply({
                content: "Only the promise author can answer this reminder.",
                ...privateInteractionFlags(interaction),
            });
            return true;
        }

        if (check.status !== "PENDING") {
            await interaction.reply({
                content: "This reminder was already answered.",
                ...privateInteractionFlags(interaction),
            });
            return true;
        }

        const reason = normalizeMessageContent(
            readModalTextInput(interaction, PROMISE_NO_REASON_FIELD_ID),
            260
        );
        const retry = normalizeMessageContent(
            readModalTextInput(interaction, PROMISE_NO_RETRY_FIELD_ID),
            140
        );
        const fallback = normalizeMessageContent(
            readModalTextInput(interaction, PROMISE_NO_FALLBACK_FIELD_ID),
            220
        );
        if (!reason.length || !retry.length || !fallback.length) {
            await interaction.reply({
                content:
                    "Please fill in what happened, when you'll try again, and your smaller comeback step.",
                ...privateInteractionFlags(interaction),
            });
            return true;
        }
        const recoveryDetails = buildPromiseNoResponseDetails({
            reason,
            retry,
            fallback,
        });

        await answerPromiseCheck({
            checkId,
            status: "NO",
            reason: recoveryDetails,
        });

        await interaction.reply({
            components: [buildPromiseReasonSavedContainer(recoveryDetails)],
            ...privateInteractionFlags(interaction, true),
        });
        return true;
    }

    const modal = parseTomorrowModal(interaction.customId);
    if (!modal?.value) return false;

    const planFields = readTomorrowPlanFieldsFromModal(interaction);
    if (
        !planFields.goal.length ||
        !planFields.firstStep.length ||
        !planFields.timeBlock.length ||
        !planFields.backup.length
    ) {
        await interaction.reply({
            content:
                "Please fill in your focus, first move, time window, and backup move.",
            flags: ["Ephemeral"],
        });
        return true;
    }
    const planContent = buildTomorrowPlanContent(planFields);

    if (modal.type === "create") {
        const prompt = await getTomorrowPromptById(modal.value);
        if (!prompt) {
            await interaction.reply({
                content: "Tomorrow prompt is no longer available.",
                flags: ["Ephemeral"],
            });
            return true;
        }
        if (!interaction.guildId || interaction.guildId !== prompt.guildId) {
            await interaction.reply({
                content: "This prompt belongs to a different guild.",
                flags: ["Ephemeral"],
            });
            return true;
        }

        const draft = createTomorrowPlanDraft({
            promptId: prompt.id,
            guildId: prompt.guildId,
            channelId: prompt.channelId,
            userId: interaction.user.id,
            content: planContent,
        });

        await interaction.reply({
            components: [buildTomorrowPreviewContainer(draft)],
            flags: ["Ephemeral", "IsComponentsV2"],
        });
        return true;
    }

    const existing = getTomorrowPlanDraft(modal.value);
    if (!existing) {
        await interaction.reply({
            content: "This draft expired. Please submit again.",
            flags: ["Ephemeral"],
        });
        return true;
    }
    if (existing.userId !== interaction.user.id) {
        await interaction.reply({
            content: "Only the draft owner can modify this plan.",
            flags: ["Ephemeral"],
        });
        return true;
    }

    const updated = updateTomorrowPlanDraft(existing.id, planContent);
    if (!updated) {
        await interaction.reply({
            content: "Unable to update this draft right now.",
            flags: ["Ephemeral"],
        });
        return true;
    }

    await interaction.reply({
        components: [buildTomorrowPreviewContainer(updated)],
        flags: ["Ephemeral", "IsComponentsV2"],
    });
    return true;
};

const handleDreamersDedicatedInteraction = async (interaction: Interaction) => {
    try {
        if (interaction.isChatInputCommand()) {
            await handleDreamersWhoAmICommand(interaction);
            return;
        }
        if (interaction.isButton()) {
            await handleDreamersButtonInteraction(interaction);
            return;
        }
        if (interaction.isModalSubmit()) {
            await handleDreamersModalInteraction(interaction);
        }
    } catch (error) {
        console.error("Dreamer's Companion dedicated interaction failed:", error);
    }
};

const registerDreamersDedicatedWhoAmICommand = async (
    clientId: string,
    token: string
) => {
    const rest = new REST().setToken(token);
    await rest.put(
        Routes.applicationGuildCommands(clientId, DREAMERS_SECRET_GUILD_ID),
        {
            body: [
                {
                    name: "whoami",
                    description: "View your Dreamer's Companion journey pages.",
                },
            ],
        }
    );
};

export const initializeDreamersCompanionDedicatedClient = async () => {
    if (!isDedicatedClientMode()) return null;
    if (dreamersDedicatedClient?.isReady()) return dreamersDedicatedClient;
    if (dreamersDedicatedClientLoginPromise) {
        await dreamersDedicatedClientLoginPromise.catch(() => null);
        return dreamersDedicatedClient;
    }

    const configuredToken = getConfiguredSecretToken();
    if (!configuredToken?.token) return null;
    const token = configuredToken.token;

    const dedicated = new DiscordClient({
        intents: [
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildMessages,
            GatewayIntentBits.MessageContent,
        ],
        partials: [Partials.Channel, Partials.Message],
    });

    dedicated.on(Events.MessageCreate, (message) => {
        void processDreamersCompanionMessage(message as Message);
    });

    dedicated.on(Events.InteractionCreate, (interaction) => {
        void handleDreamersDedicatedInteraction(interaction);
    });

    dedicated.on(Events.Error, (error) => {
        dreamersDedicatedClientLoginError = String(
            error instanceof Error ? error.message : error
        );
        console.error("Dreamer's Companion dedicated bot error:", error);
    });

    dreamersDedicatedClient = dedicated;
    dreamersDedicatedClientLoginPromise = (async () => {
        try {
            await dedicated.login(token);
            dreamersDedicatedClientLoginError = null;
            const configuredClientId = normalizeGateValue(
                Configuration.secretBot.clientId
            );
            if (configuredClientId) {
                await registerDreamersDedicatedWhoAmICommand(
                    configuredClientId,
                    token
                ).catch((error) => {
                    console.error(
                        "Failed to register Dreamer's Companion dedicated commands:",
                        error
                    );
                });
            }
        } catch (error) {
            dreamersDedicatedClientLoginError = String(
                error instanceof Error ? error.message : error
            );
            console.error(
                "Failed to login Dreamer's Companion dedicated bot client:",
                error
            );
            dreamersDedicatedClient?.destroy();
            dreamersDedicatedClient = null;
        } finally {
            dreamersDedicatedClientLoginPromise = null;
        }
    })();

    await dreamersDedicatedClientLoginPromise.catch(() => null);
    return dreamersDedicatedClient;
};

const runDreamersSweep = async () => {
    if (!isDreamersCompanionRuntimeEnabled()) return;

    try {
        await sendDuePromiseReminders();
    } catch (error) {
        console.error("Dream companion reminder sweep failed:", error);
    }

    try {
        await sendTomorrowPrompts();
    } catch (error) {
        console.error("Dream companion tomorrow sweep failed:", error);
    }
};

export const startDreamersCompanionScheduler = () => {
    if (schedulerTimer) return;

    runDreamersSweep();
    schedulerTimer = setInterval(runDreamersSweep, SWEEP_INTERVAL_MS);
};

export const isPromiseCheckOwner = async (
    checkId: string,
    userId: string
): Promise<boolean> => {
    const check = await fetchPromiseCheck(checkId);
    if (!check) return false;
    return check.promise.userId === userId;
};

export const buildTomorrowPromptOpenModalForInteraction = (
    interaction: ButtonInteraction,
    promptId: string
) => {
    void interaction;
    return buildTomorrowPlanModal({
        customId: `${DREAMER_TOMORROW_MODAL_PREFIX}${promptId}`,
    });
};

export const buildTomorrowEditModalForDraft = (
    interaction: ButtonInteraction | ModalSubmitInteraction,
    draft: TomorrowPlanDraft
) => {
    void interaction;
    return buildTomorrowPlanModal({
        customId: `${DREAMER_TOMORROW_EDIT_MODAL_PREFIX}${draft.id}`,
        value: draft.content,
    });
};
