export const DREAMERS_SECRET_GUILD_ID = process.env.PRIVATE_GUILD_ID?.trim() ?? "";

const HIDDEN_GUILD_IDS = [
    DREAMERS_SECRET_GUILD_ID,
    ...(process.env.HIDDEN_GUILD_IDS ?? "").split(/[\s,]+/),
].filter(Boolean);
const hiddenGuildIdSet = new Set<string>(HIDDEN_GUILD_IDS);

export const getHiddenGuildIds = (): string[] => [...HIDDEN_GUILD_IDS];

export const isHiddenGuildId = (guildId: string | null | undefined) =>
    typeof guildId === "string" && hiddenGuildIdSet.has(guildId);

export const filterVisibleGuildEntities = <T extends { id: string }>(
    entries: Iterable<T>
) => Array.from(entries).filter((entry) => !isHiddenGuildId(entry.id));

export const appendVisibleGuildFieldFilters = (
    where: Record<string, unknown>,
    fields: string[]
) => {
    const hiddenGuildIds = getHiddenGuildIds();
    if (!hiddenGuildIds.length || !fields.length) return where;

    const visibilityFilters = fields.map((field) => ({
        OR: [{ [field]: null }, { [field]: { notIn: hiddenGuildIds } }],
    }));

    const existingAnd = Array.isArray(where.AND)
        ? (where.AND as Record<string, unknown>[])
        : where.AND
          ? [where.AND as Record<string, unknown>]
          : [];

    return {
        ...where,
        AND: [...existingAnd, ...visibilityFilters],
    };
};

export const isHiddenGuildScopedRecord = (value: {
    guildId?: string | null;
    sourceGuildId?: string | null;
}) => isHiddenGuildId(value.guildId ?? null) || isHiddenGuildId(value.sourceGuildId ?? null);
