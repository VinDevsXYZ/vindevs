import type { Request, Response } from "express";
import Configuration from "@/Configuration";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    hasDepartmentRank,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    STAFF_DEPARTMENT_DEFINITIONS,
    STAFF_DEPARTMENT_KEYS,
    type StaffDepartmentKey,
} from "@/services/StaffService/definitions";
import { Prisma } from "@/utils/prisma";

export const UNDECIDED_STAFF_APP_STATUSES = [
    "Pending",
    "UnderReview",
    "Interview",
] as const;

export type UndecidedStaffAppStatus =
    (typeof UNDECIDED_STAFF_APP_STATUSES)[number];

export const isUndecidedStaffAppStatus = (
    status: unknown,
): status is UndecidedStaffAppStatus =>
    typeof status === "string" &&
    (UNDECIDED_STAFF_APP_STATUSES as readonly string[]).includes(status);

export const resolveStaffDepartmentKey = (
    value: unknown,
): StaffDepartmentKey | null => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    return STAFF_DEPARTMENT_KEYS.includes(trimmed as StaffDepartmentKey)
        ? (trimmed as StaffDepartmentKey)
        : null;
};

export const resolveStaffDepartmentLabel = (department: string) =>
    STAFF_DEPARTMENT_DEFINITIONS.find((entry) => entry.key === department)
        ?.label ?? department;

export const buildCareersReviewUrl = (
    guildId: string,
    department: string,
    applicationId: string,
) => {
    const baseUrl = Configuration.webApp.baseUrl.replace(/\/+$/, "");
    return `${baseUrl}/staff/applications?guild=${encodeURIComponent(
        guildId,
    )}&department=${encodeURIComponent(
        department,
    )}&applicationId=${encodeURIComponent(applicationId)}`;
};

export const recordStaffApplicationEvent = async (input: {
    applicationId: string;
    actorId?: string | null;
    type: string;
    data?: Record<string, unknown> | null;
}) => {
    try {
        await Prisma.staffApplicationEvent.create({
            data: {
                applicationId: input.applicationId,
                actorId: input.actorId ?? null,
                type: input.type,
                data: (input.data ?? undefined) as never,
            },
        });
    } catch (error) {
        console.error("Failed to record staff application event:", error);
    }
};

/**
 * Loads an application and verifies the requester leads its department (or
 * is a superuser). Writes the error response itself and returns null when the
 * request must stop.
 */
export const ensureApplicationLeader = async (
    req: Request,
    res: Response,
    applicationId: string,
) => {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
        return null;
    }
    if (!applicationId) {
        res.status(400).json({
            success: false,
            error: "Missing application ID.",
        });
        return null;
    }

    const application = await Prisma.staffApplication.findUnique({
        where: { id: applicationId },
    });
    if (!application) {
        res.status(404).json({
            success: false,
            error: "Application not found.",
        });
        return null;
    }

    const access = await resolveStaffAccessSnapshot(session.user.id, {
        guildId: application.guildId,
    });
    if (!access) {
        res.status(403).json({
            success: false,
            error: "Staff access required.",
        });
        return null;
    }
    const canManage =
        access.isSuperuser ||
        hasDepartmentRank(
            access,
            application.departmentKey as StaffDepartmentKey,
            "department_leader",
        );
    if (!canManage) {
        res.status(403).json({
            success: false,
            error: "Department leader access required for this team.",
        });
        return null;
    }
    return { session, access, application };
};
