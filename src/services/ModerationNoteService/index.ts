import { Prisma } from "@/utils/prisma";

export const createModerationNote = async (input: {
    targetId: string;
    authorId: string;
    content: string;
    guildId?: string | null;
}) => {
    const trimmedContent = input.content.trim();
    if (!trimmedContent.length) {
        throw new Error("Note content cannot be empty.");
    }

    return Prisma.moderationNote.create({
        data: {
            targetId: input.targetId,
            authorId: input.authorId,
            guildId: input.guildId ?? null,
            content: trimmedContent,
        },
    });
};

import { buildInfractionVisibility } from "@/utils/moderation/guildScope";

// Notes unify cross-guild alongside infractions, honouring the calling guild's
// participation scope. Filtered in memory (not via a `where` clause) so legacy
// rows without a guildId are handled correctly under the datastore's
// missing-field semantics.
const fetchGuildScopedNotes = async (
    targetId: string,
    contextGuildId: string | null | undefined
) => {
    const notes = await Prisma.moderationNote.findMany({
        where: { targetId },
        orderBy: { createdAt: "desc" },
    });
    const isVisible = await buildInfractionVisibility(contextGuildId);
    return notes.filter((note) => isVisible(note.guildId));
};

export const fetchModerationNotes = async (
    targetId: string,
    options?: {
        guildId?: string | null;
        skip?: number;
        take?: number;
    }
) => {
    const scoped = await fetchGuildScopedNotes(targetId, options?.guildId);
    const skip = options?.skip ?? 0;
    const take = options?.take ?? 5;
    return scoped.slice(skip, skip + take);
};

export const countModerationNotes = async (
    targetId: string,
    contextGuildId?: string | null
) => {
    const scoped = await fetchGuildScopedNotes(targetId, contextGuildId);
    return scoped.length;
};
