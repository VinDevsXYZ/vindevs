import { nanoid } from "nanoid";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    type Guild,
    type GuildTextBasedChannel,
    type Message,
} from "discord.js";

const DISCORD_EPOCH = 1420070400000n;
const BULK_DELETE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const PENDING_PURGE_TTL_MS = 10 * 60 * 1000;
const FETCH_BATCH_SIZE = 100;

export const PURGE_CONFIRM_PREFIX = "PURGE_CONFIRM:";
export const PURGE_CANCEL_PREFIX = "PURGE_CANCEL:";
export const PURGE_PANEL_SELECT_PREFIX = "PURGE_PANEL_SELECT:";
export const PURGE_PANEL_MODAL_PREFIX = "PURGE_PANEL_MODAL:";

export type PurgeMode = "user" | "channel" | "keyword";

type PendingPurgeInput = {
    requestedBy: string;
    guildId: string;
    channelId: string;
    mode: PurgeMode;
    userId?: string | null;
    keyword?: string | null;
    requestedAmount?: number | null;
    messageIds: string[];
};

export type PendingPurge = {
    token: string;
    requestedBy: string;
    guildId: string;
    channelId: string;
    mode: PurgeMode;
    userId: string | null;
    keyword: string | null;
    requestedAmount: number | null;
    messageIds: string[];
    foundCount: number;
    createdAt: number;
};

type PurgeScanOptions = {
    channel: GuildTextBasedChannel;
    mode: PurgeMode;
    requestedAmount?: number | null;
    userId?: string | null;
    keyword?: string | null;
};

const pendingPurges = new Map<string, PendingPurge>();

const pruneExpiredPendingPurges = () => {
    const now = Date.now();
    for (const [token, pending] of pendingPurges.entries()) {
        if (now - pending.createdAt > PENDING_PURGE_TTL_MS) {
            pendingPurges.delete(token);
        }
    }
};

const normalizeKeyword = (value: string) => value.trim().toLowerCase();

const messageMatches = (
    message: Message,
    mode: PurgeMode,
    userId: string | null,
    keyword: string | null
) => {
    if (mode === "channel") return true;
    if (mode === "user") return Boolean(userId && message.author.id === userId);
    if (!keyword) return false;
    return message.content.toLowerCase().includes(keyword);
};

const snowflakeToTimestamp = (snowflake: string) => {
    try {
        return Number((BigInt(snowflake) >> 22n) + DISCORD_EPOCH);
    } catch {
        return 0;
    }
};

const chunkArray = <T>(items: T[], size: number) => {
    const chunks: T[][] = [];
    for (let index = 0; index < items.length; index += size) {
        chunks.push(items.slice(index, index + size));
    }
    return chunks;
};

export const buildPurgeConfirmationRow = (token: string) =>
    new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(`${PURGE_CONFIRM_PREFIX}${token}`)
            .setLabel("Confirm Purge")
            .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
            .setCustomId(`${PURGE_CANCEL_PREFIX}${token}`)
            .setLabel("Cancel")
            .setStyle(ButtonStyle.Secondary)
    );

export const buildPurgeSelectionRows = (channelId: string, targetUserId: string) => {
    const select = new StringSelectMenuBuilder()
        .setCustomId(buildPurgePanelSelectCustomId(channelId, targetUserId))
        .setPlaceholder("Select purge type")
        .addOptions(
            {
                label: "Purge User Messages",
                description: "Delete messages from the selected user.",
                value: "user",
            },
            {
                label: "Purge Channel Messages",
                description: "Delete recent messages in this channel.",
                value: "channel",
            },
            {
                label: "Purge Messages With Keyword",
                description: "Delete messages containing a keyword.",
                value: "keyword",
            }
        );

    return [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)];
};

export const buildPurgePanelSelectCustomId = (
    channelId: string,
    targetUserId: string
) => `${PURGE_PANEL_SELECT_PREFIX}${channelId}:${targetUserId}`;

export const parsePurgePanelSelectCustomId = (customId: string) => {
    if (!customId.startsWith(PURGE_PANEL_SELECT_PREFIX)) return null;
    const body = customId.slice(PURGE_PANEL_SELECT_PREFIX.length);
    const [channelId, targetUserId] = body.split(":");
    if (!channelId || !targetUserId) return null;
    return { channelId, targetUserId };
};

export const buildPurgePanelModalCustomId = (
    mode: PurgeMode,
    channelId: string,
    targetUserId?: string
) => `${PURGE_PANEL_MODAL_PREFIX}${mode}:${channelId}:${targetUserId ?? "0"}`;

export const parsePurgePanelModalCustomId = (customId: string) => {
    if (!customId.startsWith(PURGE_PANEL_MODAL_PREFIX)) return null;
    const body = customId.slice(PURGE_PANEL_MODAL_PREFIX.length);
    const [mode, channelId, targetUserId] = body.split(":");
    if (!mode || !channelId || !targetUserId) return null;
    if (mode !== "user" && mode !== "channel" && mode !== "keyword") {
        return null;
    }
    return {
        mode: mode as PurgeMode,
        channelId,
        targetUserId: targetUserId === "0" ? "" : targetUserId,
    };
};

export const parsePositiveIntegerInput = (
    raw: string,
    options?: { optional?: boolean }
) => {
    const value = raw.trim();
    if (!value.length) {
        if (options?.optional) {
            return { value: null, error: null as string | null };
        }
        return {
            value: null,
            error: "Provide a positive whole number.",
        };
    }

    if (!/^\d+$/.test(value)) {
        return {
            value: null,
            error: "Provide a positive whole number.",
        };
    }

    const parsed = Number.parseInt(value, 10);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        return {
            value: null,
            error: "Provide a valid number greater than zero.",
        };
    }

    return { value: parsed, error: null as string | null };
};

export const resolveGuildTextChannelById = async (
    guild: Guild,
    channelId: string
) => {
    const channel =
        guild.channels.cache.get(channelId) ??
        (await guild.channels.fetch(channelId).catch(() => null));
    if (!channel || !channel.isTextBased() || !("messages" in channel)) {
        return null;
    }
    return channel as GuildTextBasedChannel;
};

export const scanPurgeCandidates = async ({
    channel,
    mode,
    requestedAmount,
    userId,
    keyword,
}: PurgeScanOptions) => {
    const targetAmount =
        typeof requestedAmount === "number" && requestedAmount > 0
            ? requestedAmount
            : null;
    const normalizedKeyword =
        mode === "keyword" && keyword ? normalizeKeyword(keyword) : null;

    const messageIds: string[] = [];
    let before: string | undefined;

    while (targetAmount === null || messageIds.length < targetAmount) {
        const batch = await channel.messages.fetch({
            limit: FETCH_BATCH_SIZE,
            before,
        });
        if (!batch.size) break;

        for (const message of batch.values()) {
            if (!messageMatches(message, mode, userId ?? null, normalizedKeyword)) {
                continue;
            }
            messageIds.push(message.id);
            if (targetAmount !== null && messageIds.length >= targetAmount) {
                break;
            }
        }

        const nextCursor = batch.last()?.id;
        if (!nextCursor) break;
        before = nextCursor;
    }

    return {
        messageIds,
        foundCount: messageIds.length,
    };
};

export const createPendingPurge = (input: PendingPurgeInput): PendingPurge => {
    pruneExpiredPendingPurges();
    const token = nanoid(10);
    const pending: PendingPurge = {
        token,
        requestedBy: input.requestedBy,
        guildId: input.guildId,
        channelId: input.channelId,
        mode: input.mode,
        userId: input.userId ?? null,
        keyword: input.keyword ?? null,
        requestedAmount: input.requestedAmount ?? null,
        messageIds: [...input.messageIds],
        foundCount: input.messageIds.length,
        createdAt: Date.now(),
    };
    pendingPurges.set(token, pending);
    return pending;
};

export const getPendingPurge = (token: string) => {
    pruneExpiredPendingPurges();
    return pendingPurges.get(token) ?? null;
};

export const takePendingPurge = (token: string) => {
    pruneExpiredPendingPurges();
    const existing = pendingPurges.get(token) ?? null;
    if (existing) {
        pendingPurges.delete(token);
    }
    return existing;
};

export const cancelPendingPurge = (token: string) => {
    pruneExpiredPendingPurges();
    return pendingPurges.delete(token);
};

export const executePurgeByMessageIds = async (
    channel: GuildTextBasedChannel,
    messageIds: string[]
) => {
    const now = Date.now();
    const bulkCandidates: string[] = [];
    const manualDeletes: string[] = [];

    for (const messageId of messageIds) {
        const createdAt = snowflakeToTimestamp(messageId);
        if (createdAt && now - createdAt < BULK_DELETE_MAX_AGE_MS) {
            bulkCandidates.push(messageId);
        } else {
            manualDeletes.push(messageId);
        }
    }

    let deleted = 0;
    let failed = 0;

    if ("bulkDelete" in channel && typeof channel.bulkDelete === "function") {
        const chunks = chunkArray(bulkCandidates, 100);
        for (const chunk of chunks) {
            try {
                const result = await channel.bulkDelete(chunk, true);
                deleted += result.size;
                for (const id of chunk) {
                    if (!result.has(id)) {
                        manualDeletes.push(id);
                    }
                }
            } catch {
                manualDeletes.push(...chunk);
            }
        }
    } else {
        manualDeletes.push(...bulkCandidates);
    }

    for (const messageId of manualDeletes) {
        try {
            await channel.messages.delete(messageId);
            deleted += 1;
        } catch {
            failed += 1;
        }
    }

    return { deleted, failed };
};

const formatScope = (pending: Pick<
    PendingPurge,
    "mode" | "channelId" | "userId" | "keyword" | "requestedAmount"
>) => {
    if (pending.mode === "user") {
        const amountText = pending.requestedAmount
            ? `up to **${pending.requestedAmount}**`
            : "all";
        return `${amountText} messages from <@${pending.userId}> in <#${pending.channelId}>`;
    }

    if (pending.mode === "channel") {
        return `up to **${pending.requestedAmount ?? 0}** recent messages in <#${pending.channelId}>`;
    }

    const keywordText = pending.keyword ? `\`${pending.keyword}\`` : "`<empty>`";
    if (pending.requestedAmount) {
        return `up to **${pending.requestedAmount}** messages containing ${keywordText} in <#${pending.channelId}>`;
    }
    return `all messages containing ${keywordText} in <#${pending.channelId}>`;
};

export const buildPurgeConfirmationContent = (
    pending: Pick<
        PendingPurge,
        "mode" | "channelId" | "userId" | "keyword" | "requestedAmount" | "foundCount"
    >
) =>
    [
        `Found **${pending.foundCount}** message${pending.foundCount === 1 ? "" : "s"} matching ${formatScope(
            pending
        )}.`,
        "Confirm purge?",
    ].join("\n");
