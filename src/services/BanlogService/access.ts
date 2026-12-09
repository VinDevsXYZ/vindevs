import {
    resolveStaffAccessSnapshot,
    hasAnyDepartmentOf,
} from "@/services/StaffService/permissions";
import type { StaffDepartmentKey } from "@/services/StaffService/definitions";

/**
 * Banlog is a scam-investigation tool, it was intentionally built for scam
 * investigators to file scam banlogs (on the site and via /banlog), NOT locked to
 * superusers. Gate it to the scam-investigation department (administration and
 * superusers are always allowed).
 */
export const BANLOG_DEPARTMENTS: StaffDepartmentKey[] = [
    "scam_investigation",
    "administration",
];

export const canManageBanlogs = async (
    userId: string,
    options?: { guildId?: string | null; memberRoleIds?: string[] }
): Promise<boolean> => {
    const access = await resolveStaffAccessSnapshot(userId, {
        guildId: options?.guildId ?? null,
        memberRoleIds: options?.memberRoleIds ?? [],
    });
    // hasAnyDepartmentOf short-circuits true for superusers.
    return hasAnyDepartmentOf(access, BANLOG_DEPARTMENTS);
};
