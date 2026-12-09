export const resolveGuildMemberCount = (
    ...values: unknown[]
): number | null => {
    for (const value of values) {
        const numericValue = Number(value);
        if (Number.isFinite(numericValue) && numericValue > 0) {
            return Math.round(numericValue);
        }
    }
    return null;
};

export const formatGuildMemberCount = (value: number | null | undefined) => {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        return "Unknown";
    }
    if (value < 1_000) {
        return Math.round(value).toLocaleString("en-US");
    }

    const thousands = value / 1_000;
    const decimals = thousands >= 10 ? 1 : 2;
    const compactValue = thousands.toFixed(decimals).replace(/\.?0+$/, "");
    return `${compactValue}K`;
};

export const formatExactGuildMemberCount = (
    value: number | null | undefined,
) => {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        return "Member count unavailable";
    }
    return `${Math.round(value).toLocaleString("en-US")} members`;
};

export const buildGuildInitials = (name: string) => {
    const normalizedName = String(name ?? "").trim();
    const parts = normalizedName
        .split(/\s+/)
        .map((part) => part.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, ""))
        .filter(Boolean);
    const initials = parts
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? "")
        .join("");
    return initials || normalizedName.slice(0, 2).toUpperCase() || "G";
};

/**
 * The first real Discord invite among a guild's published links.
 *
 * Deliberately strict: https only, and only discord.gg or discord.com/invite/.
 * These links are written by the guild, so a "join" button has to point at
 * Discord and nowhere else — anything else published under that label would be
 * an open redirect wearing the platform's own button.
 */
export const findDiscordInviteUrl = (
    links: Array<{ url: string }> | null | undefined,
) => {
    for (const link of links ?? []) {
        try {
            const url = new URL(link.url);
            const hostname = url.hostname.toLowerCase();
            const isInvite =
                hostname === "discord.gg" ||
                ((hostname === "discord.com" ||
                    hostname === "www.discord.com") &&
                    url.pathname.startsWith("/invite/"));
            if (url.protocol === "https:" && isInvite) {
                return url.toString();
            }
        } catch {
            // Not a URL at all; the next link gets its turn.
        }
    }
    return undefined;
};
