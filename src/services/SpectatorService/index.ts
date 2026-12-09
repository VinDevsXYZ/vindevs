import { EventEmitter } from "node:events";
import { container } from "@sapphire/framework";
import { Prisma, logPrismaError } from "@utils/prisma";

export type SpectatorAttachment = {
    url: string;
    name: string;
    contentType: string | null;
    isImage: boolean;
};

export type SpectatorEmbed = {
    title: string | null;
    description: string | null;
    url: string | null;
    imageUrl: string | null;
    thumbnailUrl: string | null;
    providerName: string | null;
};

export type SpectatorMessage = {
    id: string;
    guildId: string;
    channelId: string;
    authorId: string;
    authorName: string;
    authorAvatar: string;
    bot: boolean;
    content: string;
    attachments: SpectatorAttachment[];
    embeds: SpectatorEmbed[];
    createdAt: number;
};

export type SpectatorChannelConfig = {
    id: string;
    guildId: string;
    channelId: string;
    label: string;
    position: number;
};

const BUFFER_LIMIT = 60;
const BACKFILL_LIMIT = 30;
const CONFIG_TTL_MS = 30_000;

const buffers = new Map<string, SpectatorMessage[]>();
const backfilled = new Set<string>();

class SpectatorBus extends EventEmitter {}
export const spectatorBus = new SpectatorBus();
spectatorBus.setMaxListeners(0);

let configCache: SpectatorChannelConfig[] = [];
let configCachedAt = 0;
let enabledChannelIds = new Set<string>();

const isImageAttachment = (contentType: string | null, name: string) => {
    if (contentType && contentType.startsWith("image/")) return true;
    return /\.(png|jpe?g|gif|webp|avif)$/i.test(name);
};

const normalizeMessage = (message: any): SpectatorMessage | null => {
    try {
        const guildId = message.guildId ?? message.guild?.id ?? "";
        const channelId = message.channelId ?? message.channel?.id ?? "";
        if (!channelId) return null;
        const attachments: SpectatorAttachment[] = Array.from(
            message.attachments?.values?.() ?? []
        ).map((att: any) => {
            const name = String(att?.name ?? "attachment");
            const contentType = att?.contentType ?? null;
            return {
                url: String(att?.url ?? ""),
                name,
                contentType,
                isImage: isImageAttachment(contentType, name),
            };
        });
        const embeds: SpectatorEmbed[] = Array.from(
            message.embeds?.values?.() ?? message.embeds ?? []
        ).map((embed: any) => ({
            title: embed?.title ? String(embed.title) : null,
            description: embed?.description ? String(embed.description) : null,
            url: embed?.url ? String(embed.url) : null,
            imageUrl: embed?.image?.url ? String(embed.image.url) : null,
            thumbnailUrl: embed?.thumbnail?.url ? String(embed.thumbnail.url) : null,
            providerName: embed?.provider?.name ? String(embed.provider.name) : null,
        })).filter(
            (embed) =>
                Boolean(
                    embed.title ||
                        embed.description ||
                        embed.url ||
                        embed.imageUrl ||
                        embed.thumbnailUrl
                )
        );
        const authorName =
            message.member?.displayName ??
            message.author?.globalName ??
            message.author?.username ??
            message.author?.tag ??
            "Unknown";
        let authorAvatar = "";
        try {
            authorAvatar =
                message.author?.displayAvatarURL?.({
                    extension: "png",
                    size: 64,
                }) ?? "";
        } catch {
            authorAvatar = "";
        }
        return {
            id: String(message.id),
            guildId: String(guildId),
            channelId: String(channelId),
            authorId: String(message.author?.id ?? ""),
            authorName: String(authorName),
            authorAvatar: String(authorAvatar),
            bot: Boolean(message.author?.bot),
            content: String(message.content ?? ""),
            attachments: attachments.filter((a) => a.url),
            embeds,
            createdAt: Number(
                message.createdTimestamp ?? Date.now()
            ),
        };
    } catch {
        return null;
    }
};

const pushToBuffer = (msg: SpectatorMessage) => {
    const list = buffers.get(msg.channelId) ?? [];
    if (list.some((m) => m.id === msg.id)) return;
    list.push(msg);
    list.sort((a, b) => a.createdAt - b.createdAt);
    if (list.length > BUFFER_LIMIT) {
        list.splice(0, list.length - BUFFER_LIMIT);
    }
    buffers.set(msg.channelId, list);
};

export const getSpectatorChannels = async (): Promise<
    SpectatorChannelConfig[]
> => {
    const now = Date.now();
    if (now - configCachedAt < CONFIG_TTL_MS && configCachedAt > 0) {
        return configCache;
    }
    try {
        const rows = await Prisma.spectatorChannel.findMany({
            where: { enabled: true },
            orderBy: { position: "asc" },
        });
        const seenChannelIds = new Set<string>();
        configCache = rows
            .map((r: any) => ({
                id: String(r.id),
                guildId: String(r.guildId),
                channelId: String(r.channelId),
                label: String(r.label),
                position: Number(r.position ?? 0),
            }))
            .filter((channel) => {
                if (seenChannelIds.has(channel.channelId)) return false;
                seenChannelIds.add(channel.channelId);
                return true;
            });
        enabledChannelIds = new Set(
            configCache.map((c) => c.channelId)
        );
        configCachedAt = now;
    } catch (error) {
        logPrismaError("spectator channels", error);
    }
    return configCache;
};

export const invalidateSpectatorConfig = () => {
    configCachedAt = 0;
};

export const isSpectatorChannel = async (
    channelId: string | null | undefined
): Promise<boolean> => {
    if (!channelId) return false;
    if (configCachedAt === 0) await getSpectatorChannels();
    return enabledChannelIds.has(channelId);
};

export const recordSpectatorMessage = async (message: any) => {
    const channelId = message?.channelId ?? message?.channel?.id;
    if (!(await isSpectatorChannel(channelId))) return;
    const normalized = normalizeMessage(message);
    if (!normalized) return;
    pushToBuffer(normalized);
    spectatorBus.emit("message", normalized);
};

const backfillChannel = async (channelId: string) => {
    if (backfilled.has(channelId)) return;
    backfilled.add(channelId);
    try {
        const channel: any = await container.client.channels.fetch(
            channelId
        );
        if (!channel || typeof channel.messages?.fetch !== "function") {
            return;
        }
        const fetched = await channel.messages.fetch({
            limit: BACKFILL_LIMIT,
        });
        const list: SpectatorMessage[] = [];
        for (const msg of fetched.values()) {
            const normalized = normalizeMessage(msg);
            if (normalized) list.push(normalized);
        }
        list.sort((a, b) => a.createdAt - b.createdAt);
        const existing = buffers.get(channelId) ?? [];
        const merged = [...list, ...existing];
        const seen = new Set<string>();
        const deduped = merged.filter((m) => {
            if (seen.has(m.id)) return false;
            seen.add(m.id);
            return true;
        });
        deduped.sort((a, b) => a.createdAt - b.createdAt);
        buffers.set(
            channelId,
            deduped.slice(Math.max(0, deduped.length - BUFFER_LIMIT))
        );
    } catch (error) {
        // Re-allow a future backfill attempt on failure.
        backfilled.delete(channelId);
        container.logger?.warn?.(
            `[spectator] backfill failed for ${channelId}: ${String(
                error
            )}`
        );
    }
};

export const getRecentMessages = async (
    channelId: string
): Promise<SpectatorMessage[]> => {
    if (!(await isSpectatorChannel(channelId))) return [];
    await backfillChannel(channelId);
    return [...(buffers.get(channelId) ?? [])];
};

export const warmSpectatorChannels = async () => {
    const channels = await getSpectatorChannels();
    await Promise.allSettled(
        channels.map((c) => backfillChannel(c.channelId))
    );
};

export type FeedPost = SpectatorMessage & {
    channelLabel: string;
    guildName: string;
    guildIcon: string | null;
};

export const getRecentFeedPosts = async (
    limit = 20
): Promise<FeedPost[]> => {
    const channels = await getSpectatorChannels();
    if (channels.length === 0) return [];
    await Promise.allSettled(
        channels.map((c) => backfillChannel(c.channelId))
    );
    const guildMeta = new Map<string, { name: string; icon: string | null }>();
    for (const c of channels) {
        if (guildMeta.has(c.guildId)) continue;
        let name = "";
        let icon: string | null = null;
        try {
            const g =
                container.client.guilds.cache.get(c.guildId) ??
                (await container.client.guilds
                    .fetch(c.guildId)
                    .catch(() => null));
            if (g) {
                name = g.name;
                icon = g.iconURL?.({ size: 64 }) ?? null;
            }
        } catch {
            /* best-effort */
        }
        guildMeta.set(c.guildId, { name: name || "server", icon });
    }
    const channelLabelById = new Map(
        channels.map((c) => [c.channelId, c.label])
    );
    const all: FeedPost[] = [];
    for (const c of channels) {
        const buf = buffers.get(c.channelId);
        if (!buf?.length) continue;
        const meta = guildMeta.get(c.guildId) ?? {
            name: "server",
            icon: null,
        };
        for (const m of buf) {
            all.push({
                ...m,
                channelLabel: channelLabelById.get(m.channelId) ?? "",
                guildName: meta.name,
                guildIcon: meta.icon,
            });
        }
    }
    all.sort((a, b) => b.createdAt - a.createdAt);
    return all.slice(0, Math.max(1, Math.min(limit, 100)));
};
