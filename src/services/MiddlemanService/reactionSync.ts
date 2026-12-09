import type { Message, PartialMessage } from "discord.js";
import { Prisma } from "@utils/prisma";
import {
    decodeMiddlemanMessageContent,
    encodeMiddlemanMessageContent,
    extractMiddlemanReferenceFromDiscordMessage,
} from "@/services/MiddlemanService/messagePayload";

const resolveReactionList = (message: Message | PartialMessage) =>
    Array.from(message.reactions.cache.values())
        .map((reaction) => {
            const count = Number(reaction.count ?? 0);
            if (!Number.isFinite(count) || count <= 0) return null;
            return {
                emoji: reaction.emoji.toString(),
                count: Math.floor(count),
            };
        })
        .filter((entry): entry is { emoji: string; count: number } => Boolean(entry))
        .sort((a, b) => b.count - a.count)
        .slice(0, 20);

export const syncMiddlemanMessageReactionsFromDiscord = async (
    message: Message | PartialMessage
) => {
    if (!message.channel.isDMBased()) return false;
    if (!message.author?.bot) return false;
    const reference = extractMiddlemanReferenceFromDiscordMessage({
        content: message.content,
        embeds: message.embeds.map((embed) => ({
            footer: { text: embed.footer?.text ?? null },
        })),
    });
    if (!reference.messageId) return false;

    const stored = await Prisma.middlemanMessage.findUnique({
        where: { id: reference.messageId },
    });
    if (!stored) return false;
    if (reference.caseId && stored.caseId !== reference.caseId) return false;

    const parsed = decodeMiddlemanMessageContent(stored.content);
    const reactions = resolveReactionList(message);
    const next = encodeMiddlemanMessageContent({
        text: parsed.text,
        attachments: parsed.attachments,
        replyTo: parsed.replyTo,
        reactions,
        source: parsed.source,
        discordMessageId: parsed.discordMessageId,
    });
    if (next === stored.content) return false;

    await Prisma.middlemanMessage.update({
        where: { id: stored.id },
        data: {
            content: next,
        },
    });
    return true;
};
