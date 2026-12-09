import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    createExternalIntegration,
    listExternalIntegrationsForGuild,
    revokeExternalIntegration,
    updateExternalIntegration,
} from "@/services/ExternalBotIntegrationService";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";

const isGuildOwner = (session: any, guildId: string) =>
    Boolean(
        session?.guilds?.some(
            (guild: { id: string; owner?: boolean }) =>
                guild.id === guildId && Boolean(guild.owner)
        )
    );

const canManageExternalIntegrations = async (req: Request, guildId: string) => {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return { ok: false as const, status: 401, error: "Authentication required." };
    }

    if (isHiddenGuildId(guildId)) {
        return { ok: false as const, status: 404, error: "Guild not found." };
    }

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const isOwner = isGuildOwner(session, guildId);
    const access = await resolveStaffAccessSnapshot(session.user.id, { guildId });
    const isAdmin = hasDepartment(access, "administration", { guildId });

    if (!isSuperuser && !isOwner && !isAdmin) {
        return {
            ok: false as const,
            status: 403,
            error: "Guild owner or administration access required.",
        };
    }

    return { ok: true as const, session };
};

export async function GET(req: Request, res: Response) {
    const guildId = req.params.guildId;
    if (!guildId) {
        return res.status(400).json({ success: false, error: "Missing guildId." });
    }

    const access = await canManageExternalIntegrations(req, guildId);
    if (!access.ok) {
        return res.status(access.status).json({ success: false, error: access.error });
    }

    const integrations = await listExternalIntegrationsForGuild(guildId);
    return res.json({ success: true, integrations });
}

export async function POST(req: Request, res: Response) {
    const guildId = req.params.guildId;
    if (!guildId) {
        return res.status(400).json({ success: false, error: "Missing guildId." });
    }

    const access = await canManageExternalIntegrations(req, guildId);
    if (!access.ok) {
        return res.status(access.status).json({ success: false, error: access.error });
    }

    try {
        const result = await createExternalIntegration({
            guildId,
            name: req.body?.name,
            webhookUrl: req.body?.webhookUrl,
            webhookEnabled: req.body?.webhookEnabled === true,
            createdById: access.session.user.id,
        });
        return res.json({ success: true, ...result });
    } catch (error: any) {
        return res.status(400).json({
            success: false,
            error: error?.message ?? "Failed to create API key.",
        });
    }
}

export async function PATCH(req: Request, res: Response) {
    const guildId = req.params.guildId;
    if (!guildId) {
        return res.status(400).json({ success: false, error: "Missing guildId." });
    }

    const access = await canManageExternalIntegrations(req, guildId);
    if (!access.ok) {
        return res.status(access.status).json({ success: false, error: access.error });
    }

    const integrationId =
        typeof req.body?.integrationId === "string" ? req.body.integrationId.trim() : "";
    if (!integrationId) {
        return res
            .status(400)
            .json({ success: false, error: "Missing integrationId." });
    }

    try {
        const integration = await updateExternalIntegration({
            integrationId,
            guildId,
            name: req.body?.name,
            webhookUrl: req.body?.webhookUrl,
            webhookEnabled: req.body?.webhookEnabled === true,
        });
        return res.json({ success: true, integration });
    } catch (error: any) {
        return res.status(400).json({
            success: false,
            error: error?.message ?? "Failed to update integration.",
        });
    }
}

export async function DELETE(req: Request, res: Response) {
    const guildId = req.params.guildId;
    if (!guildId) {
        return res.status(400).json({ success: false, error: "Missing guildId." });
    }

    const access = await canManageExternalIntegrations(req, guildId);
    if (!access.ok) {
        return res.status(access.status).json({ success: false, error: access.error });
    }

    const integrationId =
        typeof req.body?.integrationId === "string" ? req.body.integrationId.trim() : "";
    if (!integrationId) {
        return res
            .status(400)
            .json({ success: false, error: "Missing integrationId." });
    }

    try {
        const integration = await revokeExternalIntegration({
            integrationId,
            guildId,
            revokedById: access.session.user.id,
        });
        return res.json({ success: true, integration });
    } catch (error: any) {
        return res.status(400).json({
            success: false,
            error: error?.message ?? "Failed to revoke integration.",
        });
    }
}
