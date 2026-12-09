import Configuration from "@/Configuration";
import { Prisma } from "@/utils/prisma";
import { resolveStaffGuildsForUser } from "@/services/StaffService/access";
import type { StaffAccessSnapshot } from "@/services/StaffService/permissions";

export type StaffIdentity = { username: string | null; avatarUrl: string | null };

/**
 * Resolves best-effort display name + avatar for a set of Discord IDs from the
 * latest UserIdentitySnapshot. Missing users resolve to null fields.
 */
export const resolveStaffIdentities = async (
    userIds: string[]
): Promise<Map<string, StaffIdentity>> => {
    const result = new Map<string, StaffIdentity>();
    const unique = Array.from(new Set(userIds.filter(Boolean)));
    if (!unique.length) return result;
    const snapshots = await Prisma.userIdentitySnapshot
        .findMany({
            where: { userId: { in: unique } },
            orderBy: { capturedAt: "desc" },
            select: { userId: true, username: true, avatarUrl: true },
        })
        .catch(() => [] as { userId: string; username: string | null; avatarUrl: string | null }[]);
    for (const snapshot of snapshots) {
        if (!result.has(snapshot.userId)) {
            result.set(snapshot.userId, {
                username: snapshot.username,
                avatarUrl: snapshot.avatarUrl,
            });
        }
    }
    return result;
};

export type StaffGuildOption = { id: string; name: string };

export type ActiveStaffGuild = {
    guildId: string;
    guilds: StaffGuildOption[];
};

/**
 * Resolves which guild a Staff OS dashboard page should operate on. Prefers an
 * explicit `?guild=` selection, then the home (VinDevs) guild, then the first
 * guild the user has staff access to.
 */
export const resolveActiveStaffGuild = async (
    userId: string,
    requestedGuildId?: string | null,
    precomputedAccess?: StaffAccessSnapshot | null
): Promise<ActiveStaffGuild> => {
    const guilds = (
        await resolveStaffGuildsForUser(userId, precomputedAccess ?? undefined)
    ).map((guild) => ({ id: guild.id, name: guild.name }));

    const homeGuildId = Configuration.discordApp.servers.main;
    const requested = requestedGuildId?.trim();

    let guildId =
        (requested && guilds.some((guild) => guild.id === requested)
            ? requested
            : null) ??
        (guilds.some((guild) => guild.id === homeGuildId)
            ? homeGuildId
            : null) ??
        guilds[0]?.id ??
        homeGuildId;

    return { guildId, guilds };
};

/** Renders a small guild switcher (only when the user has more than one). */
export const renderStaffGuildSwitcher = (
    basePath: string,
    active: ActiveStaffGuild,
    escapeHtml: (value: string) => string
): string => {
    if (active.guilds.length <= 1) return "";
    const options = active.guilds
        .map(
            (guild) =>
                `<option value="${escapeHtml(guild.id)}"${guild.id === active.guildId ? " selected" : ""}>${escapeHtml(guild.name)}</option>`
        )
        .join("");
    return `
        <form method="GET" action="${escapeHtml(basePath)}" class="staff-guild-switcher" style="margin-bottom:16px;">
            <label class="subtle" style="display:flex;gap:8px;align-items:center;">
                <span>Server</span>
                <select name="guild" onchange="this.form.submit()">${options}</select>
            </label>
        </form>
    `;
};
