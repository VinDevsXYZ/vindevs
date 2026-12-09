import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    buildRobloxPermissionSnapshot,
    disableRobloxAutomation,
    getRobloxAutomationStatus,
    introspectRobloxOpenCloudApiKey,
    upsertRobloxOpenCloudApiKey,
} from "@/services/Payments/robloxAutomation";

const ensureSuperuser = (req: Request, res: Response) => {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        res.status(401).json({ success: false, error: "Authentication required." });
        return null;
    }
    if (!canManageVinDevsStaff(session.user.id)) {
        res.status(403).json({ success: false, error: "Superuser access required." });
        return null;
    }
    return session;
};

export async function GET(req: Request, res: Response) {
    if (!ensureSuperuser(req, res)) return;
    return res.json({ success: true, status: await getRobloxAutomationStatus() });
}

export async function POST(req: Request, res: Response) {
    const session = ensureSuperuser(req, res);
    if (!session) return;

    const action = typeof req.body?.action === "string" ? req.body.action : "rotate";
    if (action === "disable") {
        const saved = await disableRobloxAutomation(session.user.id);
        return res.json({
            success: true,
            saved,
            status: await getRobloxAutomationStatus(),
        });
    }
    if (action === "test") {
        const apiKey = typeof req.body?.apiKey === "string" ? req.body.apiKey : "";
        try {
            const result = await introspectRobloxOpenCloudApiKey(apiKey);
            const scopes = Array.isArray(result.scopes) ? result.scopes : [];
            const permissionSnapshot = buildRobloxPermissionSnapshot(scopes);
            return res.json({
                success: true,
                result: {
                    name: result.name ?? null,
                    authorizedUserId: result.authorizedUserId ?? null,
                    scopes,
                    permissionSnapshot,
                    enabled: result.enabled ?? null,
                    expired: result.expired ?? null,
                    expirationTimeUtc: result.expirationTimeUtc ?? null,
                },
            });
        } catch (error: any) {
            return res.status(400).json({
                success: false,
                error: error?.message ?? "Could not validate Roblox Open Cloud key.",
            });
        }
    }
    const apiKey = typeof req.body?.apiKey === "string" ? req.body.apiKey : "";
    const accountLabel =
        typeof req.body?.accountLabel === "string" ? req.body.accountLabel : null;
    try {
        const saved = await upsertRobloxOpenCloudApiKey({
            apiKey,
            accountLabel,
            updatedById: session.user.id,
        });
        return res.json({
            success: true,
            saved,
            status: await getRobloxAutomationStatus(),
        });
    } catch (error: any) {
        return res.status(400).json({
            success: false,
            error: error?.message ?? "Could not save Roblox Open Cloud credential.",
        });
    }
}
