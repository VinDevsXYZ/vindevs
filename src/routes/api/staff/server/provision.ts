import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    getStaffServer,
    registerStaffServer,
    unregisterStaffServer,
} from "@/services/StaffServerService";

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
            error: "Only superusers or administration staff can provision staff server channels.",
        });
    }

    const record = await getStaffServer();
    if (!record) {
        return res.status(400).json({
            success: false,
            error: "No staff server is registered yet. Run /staffserver register first.",
        });
    }

    try {
        const result = await registerStaffServer(record.guildId, actorId);
        return res.json({
            success: true,
            provisioned: result.provisioned,
            warnings: result.warnings,
            channels: result.record.channels,
        });
    } catch (error) {
        console.error("Failed to provision staff server channels:", error);
        return res.status(500).json({
            success: false,
            error:
                error instanceof Error
                    ? error.message
                    : "Failed to provision the staff server.",
        });
    }
}

// Unregister lives on the same registration-lifecycle endpoint.
export async function DELETE(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    const actorId = session.user.id;
    if (!canManageVinDevsStaff(actorId)) {
        return res.status(403).json({
            success: false,
            error: "Only superusers can unregister the staff server.",
        });
    }

    const record = await getStaffServer();
    if (!record) {
        return res.status(400).json({
            success: false,
            error: "No staff server is registered.",
        });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const confirm =
        typeof body.confirm === "string" ? body.confirm.trim() : "";
    if (confirm !== record.guildId) {
        return res.status(400).json({
            success: false,
            error: "Type the registered server ID exactly to confirm unregistration.",
        });
    }

    try {
        await unregisterStaffServer(actorId);
        return res.json({ success: true });
    } catch (error) {
        console.error("Failed to unregister staff server:", error);
        return res.status(500).json({
            success: false,
            error:
                error instanceof Error
                    ? error.message
                    : "Failed to unregister the staff server.",
        });
    }
}
