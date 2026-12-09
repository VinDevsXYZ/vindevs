import { Prisma } from "@utils/prisma";

export type MiddlemanReactionSummary = {
    emoji: string;
    count: number;
    mine: boolean;
};

const sanitizeEmoji = (value: unknown) => {
    const raw = typeof value === "string" ? value.trim() : "";
    // Keep it short; allow unicode emoji or a custom :shortcode:.
    return raw.slice(0, 32);
};

export const aggregateReactionsForMessages = async (
    messageIds: string[],
    viewerId: string
): Promise<Map<string, MiddlemanReactionSummary[]>> => {
    const result = new Map<string, MiddlemanReactionSummary[]>();
    if (!messageIds.length) return result;
    const rows = await Prisma.middlemanMessageReaction.findMany({
        where: { messageId: { in: messageIds } },
        select: { messageId: true, emoji: true, userId: true },
    });
    const byMessage = new Map<string, Map<string, { count: number; mine: boolean }>>();
    for (const row of rows) {
        let emojis = byMessage.get(row.messageId);
        if (!emojis) {
            emojis = new Map();
            byMessage.set(row.messageId, emojis);
        }
        const entry = emojis.get(row.emoji) ?? { count: 0, mine: false };
        entry.count += 1;
        if (row.userId === viewerId) entry.mine = true;
        emojis.set(row.emoji, entry);
    }
    for (const [messageId, emojis] of byMessage) {
        result.set(
            messageId,
            Array.from(emojis.entries())
                .map(([emoji, data]) => ({ emoji, count: data.count, mine: data.mine }))
                .sort((a, b) => b.count - a.count)
        );
    }
    return result;
};

export const toggleReaction = async (input: {
    caseId: string;
    messageId: string;
    userId: string;
    emoji: string;
}): Promise<{ reactions: MiddlemanReactionSummary[]; active: boolean } | null> => {
    const emoji = sanitizeEmoji(input.emoji);
    if (!emoji) return null;

    const existing = await Prisma.middlemanMessageReaction.findFirst({
        where: { messageId: input.messageId, userId: input.userId, emoji },
        select: { id: true },
    });

    let active: boolean;
    if (existing) {
        await Prisma.middlemanMessageReaction.delete({ where: { id: existing.id } });
        active = false;
    } else {
        await Prisma.middlemanMessageReaction.create({
            data: {
                caseId: input.caseId,
                messageId: input.messageId,
                userId: input.userId,
                emoji,
            },
        });
        active = true;
    }

    const summary = await aggregateReactionsForMessages([input.messageId], input.userId);
    return { reactions: summary.get(input.messageId) ?? [], active };
};
