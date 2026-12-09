import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    STAFF_LOG_CATEGORY_DEFINITIONS,
    setStaffLogChannel,
    type StaffLogCategory,
} from "@/services/StaffServerService";

const SNOWFLAKE_PATTERN = /^\d{17,20}$/;

const CATEGORY_KEYS = new Set<string>(
    STAFF_LOG_CATEGORY_DEFINITIONS.map((definition) => definition.key),
);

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
            error: "Only superusers or administration staff can manage staff server channels.",
        });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const category =
        typeof body.category === "string" ? body.category.trim() : "";
    if (!CATEGORY_KEYS.has(category)) {
        return res
            .status(400)
            .json({ success: false, error: "Unknown log category." });
    }

    const rawChannelId =
        typeof body.channelId === "string" ? body.channelId.trim() : "";
    if (rawChannelId && !SNOWFLAKE_PATTERN.test(rawChannelId)) {
        return res.status(400).json({
            success: false,
            error: "Channel ID must be a Discord snowflake (17-20 digits).",
        });
    }

    try {
        const record = await setStaffLogChannel(
            category as StaffLogCategory,
            rawChannelId || null,
            actorId,
        );
        return res.json({
            success: true,
            category,
            channelId: record.channels[category as StaffLogCategory] ?? null,
            channels: record.channels,
        });
    } catch (error) {
        console.error("Failed to update staff server log channel:", error);
        return res.status(500).json({
            success: false,
            error:
                error instanceof Error
                    ? error.message
                    : "Failed to update the log channel.",
        });
    }
}
