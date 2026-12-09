import { container } from "@sapphire/framework";
import { TextDisplayBuilder, type MessageCreateOptions } from "discord.js";
import { hasComponentsV2Flag } from "@/utils/discordComponentsV2";
import { getStaffServer, type StaffLogCategory } from "./index";

export type StaffLogSendResult = {
    delivered: boolean;
    channelId?: string | null;
    /** Id of the message created in the staff channel. Present only when
     *  `delivered` is true, callers that need to edit or delete the log
     *  later (e.g. review cards) can persist this alongside `channelId`. */
    messageId?: string | null;
    reason?: "unregistered" | "unmapped" | "send_failed";
    error?: string;
};

export type StaffLogPayload = {
    content?: string;
    embeds?: unknown[];
    components?: unknown[];
    files?: unknown[];
    flags?: unknown;
};

export type StaffLogSendOptions = {
    sourceGuildId?: string | null;
    sourceChannelId?: string | null;
    attribution?: boolean;
};

const MAX_CONTENT_LENGTH = 2000;

const truncateContent = (value: string) =>
    value.length > MAX_CONTENT_LENGTH
        ? `${value.slice(0, MAX_CONTENT_LENGTH - 1)}…`
        : value;

const buildAttributionLine = (options?: StaffLogSendOptions) => {
    if (!options || options.attribution === false) return null;
    const sourceGuildId = options.sourceGuildId?.trim();
    if (!sourceGuildId) return null;

    const guild = container.client.guilds.cache.get(sourceGuildId);
    const guildName = guild?.name ?? sourceGuildId;
    // `-#` must start the line so Discord renders it as subtext.
    let line = `-# ${guildName} (${sourceGuildId})`;

    const sourceChannelId = options.sourceChannelId?.trim();
    if (sourceChannelId) {
        const channel = container.client.channels.cache.get(sourceChannelId);
        const channelName =
            channel && "name" in channel && typeof channel.name === "string"
                ? channel.name
                : sourceChannelId;
        line += ` - #${channelName}`;
    }
    return line;
};

export const sendStaffLog = async (
    category: StaffLogCategory,
    payload: StaffLogPayload,
    options?: StaffLogSendOptions,
): Promise<StaffLogSendResult> => {
    let channelId: string | null = null;
    try {
        const registration = await getStaffServer();
        if (!registration || !registration.active) {
            return { delivered: false, reason: "unregistered" };
        }

        channelId = registration.channels[category] ?? null;
        if (!channelId) {
            return { delivered: false, channelId: null, reason: "unmapped" };
        }

        const client = container.client;
        const channel =
            client.channels.cache.get(channelId) ??
            (await client.channels.fetch(channelId));
        if (!channel || !channel.isSendable()) {
            return {
                delivered: false,
                channelId,
                reason: "send_failed",
                error: "Staff log channel is missing or not sendable.",
            };
        }

        // Defense in depth: never deliver into a channel outside the
        // registered staff server, no matter how the mapping was stored.
        if (
            !("guildId" in channel) ||
            channel.guildId !== registration.guildId
        ) {
            return {
                delivered: false,
                channelId,
                reason: "send_failed",
                error: "Mapped channel is outside the registered staff server.",
            };
        }

        const attribution = buildAttributionLine(options);
        const send: Record<string, unknown> = {};
        if (Array.isArray(payload.embeds) && payload.embeds.length) {
            send.embeds = payload.embeds;
        }
        if (Array.isArray(payload.files) && payload.files.length) {
            send.files = payload.files;
        }
        if (payload.flags !== undefined) {
            send.flags = payload.flags;
        }

        if (hasComponentsV2Flag(payload.flags)) {
            // ComponentsV2 messages cannot carry content, so the attribution
            // rides as a leading text display in a copied components array.
            const components = Array.isArray(payload.components)
                ? [...payload.components]
                : [];
            if (attribution) {
                components.unshift(
                    new TextDisplayBuilder().setContent(attribution),
                );
            }
            send.components = components;
        } else {
            if (Array.isArray(payload.components) && payload.components.length) {
                send.components = payload.components;
            }
            const baseContent =
                typeof payload.content === "string" && payload.content.length
                    ? payload.content
                    : null;
            const finalContent = attribution
                ? baseContent
                    ? `${attribution}\n${baseContent}`
                    : attribution
                : baseContent;
            if (finalContent) {
                send.content = truncateContent(finalContent);
            }
        }

        const sent = await channel.send(send as unknown as MessageCreateOptions);
        return { delivered: true, channelId, messageId: sent.id };
    } catch (error) {
        return {
            delivered: false,
            channelId,
            reason: "send_failed",
            error: error instanceof Error ? error.message : String(error),
        };
    }
};
