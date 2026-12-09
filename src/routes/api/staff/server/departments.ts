import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    STAFF_DEPARTMENT_KEYS,
    type StaffDepartmentKey,
} from "@/services/StaffService/definitions";
import { setDepartmentServer } from "@/services/StaffServerService";

const SNOWFLAKE_PATTERN = /^\d{17,20}$/;

const DEPARTMENT_KEYS = new Set<string>(STAFF_DEPARTMENT_KEYS);

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    const actorId = session.user.id;
    const snapshot = await resolveStaffAccessSnapshot(actorId);
    const authorized =
        canManageVinDevsStaff(actorId) ||
        hasDepartment(snapshot, "administration");
    if (!authorized) {
        return res.status(403).json({
            success: false,
            error: "Only superusers or administration staff can manage department servers.",
        });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const department =
        typeof body.department === "string" ? body.department.trim() : "";
    if (!DEPARTMENT_KEYS.has(department)) {
        return res
            .status(400)
            .json({ success: false, error: "Unknown staff department." });
    }

    const rawGuildId =
        typeof body.guildId === "string" ? body.guildId.trim() : "";
    if (rawGuildId && !SNOWFLAKE_PATTERN.test(rawGuildId)) {
        return res.status(400).json({
            success: false,
            error: "Server ID must be a Discord snowflake (17-20 digits).",
        });
    }

    try {
        const record = await setDepartmentServer(
            department as StaffDepartmentKey,
            rawGuildId || null,
            actorId,
        );
        return res.json({
            success: true,
            department,
            guildId:
                record.departmentServers[department as StaffDepartmentKey]
                    ?.guildId ?? null,
            departmentServers: record.departmentServers,
        });
    } catch (error) {
        console.error("Failed to update staff department server:", error);
        return res.status(500).json({
            success: false,
            error:
                error instanceof Error
                    ? error.message
                    : "Failed to update the department server.",
        });
    }
}
