import {
    getAllGuilds,
    canManageVinDevsStaff,
    initializeServerDirectory,
} from "@/services/GuildService";
import { getDiscordMemberHasRole } from "@/services/StaffService/discordMemberRoles";
import {
    resolveStaffAccessSnapshot,
    type StaffAccessSnapshot,
} from "@/services/StaffService/permissions";

export const resolveStaffGuildsForUser = async (
    userId: string,
    precomputedAccess?: StaffAccessSnapshot | null,
    candidateGuildIds?: string[] | null
) => {
    await initializeServerDirectory();
    const candidateGuildIdSet = new Set(
        Array.isArray(candidateGuildIds) ? candidateGuildIds.filter(Boolean) : []
    );
    const guilds = (await getAllGuilds()).filter((guild) =>
        candidateGuildIdSet.size ? candidateGuildIdSet.has(guild.id) : true
    );
    if (canManageVinDevsStaff(userId)) {
        return guilds;
    }

    const accessible: typeof guilds = [];

    const access = precomputedAccess ?? (await resolveStaffAccessSnapshot(userId));
    if (access.departments.some((entry) => !entry.guildId)) {
        return guilds;
    }

    const departmentGuildIds = new Set(
        access.departments
            .map((entry) => entry.guildId)
            .filter((guildId): guildId is string => Boolean(guildId))
    );
    if (departmentGuildIds.size > 0) {
        for (const guild of guilds) {
            if (departmentGuildIds.has(guild.id)) {
                accessible.push(guild);
            }
        }
        return accessible;
    }

    return accessible;
};

export const hasHandpickedPrivileges = async (userId: string) => {
    if (canManageVinDevsStaff(userId)) return true;

    await initializeServerDirectory();
    const guilds = await getAllGuilds();

    const matches = await Promise.all(
        guilds.map(async (guild) => {
            const handpickedRoleId = guild.verificationConfig?.handpickedRoleId;
            if (!handpickedRoleId) return false;
            return getDiscordMemberHasRole(userId, guild.id, handpickedRoleId);
        })
    );

    return matches.some(Boolean);
};
