import type { ChatInputCommandInteraction } from "discord.js";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    resolveStaffAccessSnapshot,
    hasAnyDepartmentLeader,
    type StaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    STAFF_DEPARTMENT_DEFINITIONS,
    STAFF_RANK_DEFINITIONS,
    type StaffDepartmentKey,
    type StaffRankKey,
} from "@/services/StaffService/definitions";

/** Discord slash-command choices for departments and ranks. */
export const DEPARTMENT_CHOICES = STAFF_DEPARTMENT_DEFINITIONS.map((entry) => ({
    name: entry.label,
    value: entry.key,
}));

export const RANK_CHOICES = STAFF_RANK_DEFINITIONS.map((entry) => ({
    name: entry.label,
    value: entry.key,
}));

export const departmentLabel = (key: StaffDepartmentKey) =>
    STAFF_DEPARTMENT_DEFINITIONS.find((entry) => entry.key === key)?.label ??
    key;

export const rankLabel = (key: StaffRankKey) =>
    STAFF_RANK_DEFINITIONS.find((entry) => entry.key === key)?.label ?? key;

export const isDepartmentKey = (value: string): value is StaffDepartmentKey =>
    STAFF_DEPARTMENT_DEFINITIONS.some((entry) => entry.key === value);

export const isRankKey = (value: string): value is StaffRankKey =>
    STAFF_RANK_DEFINITIONS.some((entry) => entry.key === value);

export type StaffCommandContext = {
    actorId: string;
    guildId: string;
    snapshot: StaffAccessSnapshot;
    isLeader: boolean;
    isSuperuser: boolean;
};

/**
 * Resolves the invoking user's staff context for a guild-scoped command.
 * Returns null (after replying) when invoked outside a guild.
 */
export const resolveStaffCommandContext = async (
    interaction: ChatInputCommandInteraction
): Promise<StaffCommandContext | null> => {
    const guildId = interaction.guildId;
    if (!guildId) return null;
    const actorId = interaction.user.id;
    const snapshot = await resolveStaffAccessSnapshot(actorId, { guildId });
    const isSuperuser = canManageVinDevsStaff(actorId);
    const isLeader = isSuperuser || hasAnyDepartmentLeader(snapshot);
    return { actorId, guildId, snapshot, isLeader, isSuperuser };
};
