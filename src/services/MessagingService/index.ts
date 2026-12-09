import Configuration from "@/Configuration";
import { container } from "@sapphire/framework";
import {
    REST,
    Routes,
    type APIEmbed,
    type MessageCreateOptions,
} from "discord.js";
import {
    COMPONENTS_V2_FLAG,
    componentsToJSON,
    normalizeMessagePayloadToComponentsV2,
} from "@/utils/discordComponentsV2";
import {
    body,
    buildCard,
    type MessageTone,
} from "@/utils/discordMessageLayout";
import Colours from "@/utils/Colours";

const relayTokens = (Configuration.discordApp.messaging.dmTokens ?? []).filter(
    (token) => typeof token === "string" && token.trim().length > 0
);

const restClients = relayTokens.map(
    (token) => new REST({ version: "10" }).setToken(token)
);

const DEFAULT_DM_COLOUR = 0x5865f2;

type DirectMessageTemplate = {
    title: string;
    lines: string[];
    footer?: string[];
    colour?: number;
};

type DirectMessagePayload = {
    userId: string;
    content?: string;
    embed?: APIEmbed;
    embeds?: APIEmbed[];
    components?: unknown[];
};

const buildEmbedFromTemplate = (template: DirectMessageTemplate): APIEmbed => {
    const description = template.lines.filter(Boolean).join("\n");
    const footerText = template.footer
        ?.filter((entry) => entry && entry.length)
        .join(" - ");

    return {
        title: template.title,
        description,
        color: template.colour ?? DEFAULT_DM_COLOUR,
        footer: footerText ? { text: footerText } : undefined,
        timestamp: new Date().toISOString(),
    };
};

type DispatchPayload = {
    userId: string;
    content?: string;
    embed?: APIEmbed;
    embeds?: APIEmbed[];
    components?: unknown[];
    flags?: number;
};

const DISCORD_ERROR_CANNOT_DM_USER = 50007;
const DISCORD_ERROR_INVALID_RECIPIENTS = 50033;
const DISCORD_ERROR_CANNOT_DM_USER_RESTRICTED = 50278;
const NON_FATAL_DM_ERROR_CODES = new Set([
    DISCORD_ERROR_CANNOT_DM_USER,
    DISCORD_ERROR_INVALID_RECIPIENTS,
    DISCORD_ERROR_CANNOT_DM_USER_RESTRICTED,
]);
const CANNOT_DM_WARNING_COOLDOWN_MS = 30 * 60 * 1000;
const cannotDmWarningCache = new Map<string, number>();

const extractDiscordErrorCode = (error: unknown): number | null => {
    if (!error || typeof error !== "object") return null;
    const candidate = (error as { code?: unknown }).code;
    if (typeof candidate === "number") return candidate;
    if (typeof candidate === "string") {
        const parsed = Number.parseInt(candidate, 10);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
};

const shouldLogCannotDmWarning = (userId: string) => {
    const now = Date.now();
    const lastLoggedAt = cannotDmWarningCache.get(userId) ?? 0;
    if (now - lastLoggedAt < CANNOT_DM_WARNING_COOLDOWN_MS) {
        return false;
    }
    cannotDmWarningCache.set(userId, now);
    return true;
};

const sendViaRest = async (rest: REST, payload: DispatchPayload) => {
    const dmChannel = (await rest.post(Routes.userChannels(), {
        body: {
            recipient_id: payload.userId,
        },
    })) as { id: string };

    await rest.post(Routes.channelMessages(dmChannel.id), {
        body: {
            ...(payload.content ? { content: payload.content } : {}),
            ...(payload.embeds?.length
                ? { embeds: payload.embeds.slice(0, 10) }
                : payload.embed
                ? { embeds: [payload.embed] }
                : {}),
            ...(payload.components?.length
                ? { components: payload.components }
                : {}),
            ...(payload.flags ? { flags: payload.flags } : {}),
        },
    });
};

export const buildStandardDmEmbed = (template: DirectMessageTemplate) =>
    buildEmbedFromTemplate(template);

export const sendUserDirectMessage = async ({
    userId,
    content,
    embed,
    embeds,
    components,
}: DirectMessagePayload & { userId: string }) => {
    if (!content && !embed && !embeds?.length && !components?.length) {
        throw new Error(
            "Direct messages require content, embed, or components."
        );
    }

    const normalizedPayload = normalizeMessagePayloadToComponentsV2({
        content: content ?? undefined,
        embeds: embeds?.length ? embeds.slice(0, 10) : embed ? [embed] : [],
        components: components?.length ? components : [],
    });

    const messagePayload: DispatchPayload = {
        userId,
        content: undefined,
        embed: undefined,
        embeds: undefined,
        components: componentsToJSON(normalizedPayload.components ?? []),
        flags: COMPONENTS_V2_FLAG,
    };

    let cannotDmFromRelay = false;

    for (const rest of restClients) {
        try {
            await sendViaRest(rest, messagePayload);
            return true;
        } catch (error) {
            if (NON_FATAL_DM_ERROR_CODES.has(extractDiscordErrorCode(error) ?? -1)) {
                cannotDmFromRelay = true;
                continue;
            }
            console.error("Relay DM attempt failed:", error);
        }
    }

    try {
        const client = container.client;
        if (!client?.isReady?.()) {
            if (shouldLogCannotDmWarning(userId)) {
                console.warn(
                    "Primary client DM fallback skipped: Discord client is not ready.",
                    { userId }
                );
            }
            return false;
        }
        const targetUser =
            client.users.cache.get(userId) ?? (await client.users.fetch(userId));
        if (!targetUser) return false;

        await targetUser.send({
            content: messagePayload.content || undefined,
            embeds: undefined,
            components:
                messagePayload.components as MessageCreateOptions["components"],
            flags: ["IsComponentsV2"],
        });
        return true;
    } catch (error) {
        if (NON_FATAL_DM_ERROR_CODES.has(extractDiscordErrorCode(error) ?? -1)) {
            if (cannotDmFromRelay && shouldLogCannotDmWarning(userId)) {
                console.warn(
                    "Unable to DM user from relay tokens and primary client (non-fatal).",
                    {
                        userId,
                        reason: "User has DMs closed, blocked the bot, or has restricted DM privacy.",
                    }
                );
            }
            return false;
        }
        console.error("Primary client DM fallback failed:", error);
        return false;
    }
};

export type { DirectMessageTemplate, DirectMessagePayload };
