import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    createSpectatorChannel,
    deleteSpectatorChannel,
    updateSpectatorChannel,
} from "@/services/DiscoveryService";
import { invalidateSpectatorConfig } from "@/services/SpectatorService";

const str = (v: unknown, max = 200) =>
    typeof v === "string" ? v.trim().slice(0, max) : "";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        res.status(401).json({ ok: false, error: "Login required." });
        return;
    }
    const superuser = canManageVinDevsStaff(session.user.id);
    const access = await resolveStaffAccessSnapshot(session.user.id).catch(
        () => null
    );
    if (!(superuser || (access && hasDepartment(access, "administration")))) {
        res.status(403).json({
            ok: false,
            error: "Administration access required.",
        });
        return;
    }

    const action = str(req.body?.action, 16) || "create";
    try {
        if (action === "delete") {
            const id = str(req.body?.id, 64);
            if (!id) {
                res.status(400).json({ ok: false, error: "id required." });
                return;
            }
            await deleteSpectatorChannel(id);
            invalidateSpectatorConfig();
            res.json({ ok: true });
            return;
        }

        const guildId = str(req.body?.guildId, 32);
        const channelId = str(req.body?.channelId, 32);
        const label = str(req.body?.label, 80);
        const position = Number.parseInt(
            String(req.body?.position ?? "0"),
            10
        );
        if (!/^\d{5,25}$/.test(guildId) || !/^\d{5,25}$/.test(channelId)) {
            res.status(400).json({
                ok: false,
                error: "Valid Discord guild and channel IDs required.",
            });
            return;
        }
        if (!label) {
            res.status(400).json({ ok: false, error: "Label required." });
            return;
        }

        if (action === "update") {
            const id = str(req.body?.id, 64);
            if (!id) {
                res.status(400).json({ ok: false, error: "id required." });
                return;
            }
            await updateSpectatorChannel(id, {
                guildId,
                channelId,
                label,
                position: Number.isFinite(position) ? position : 0,
                enabled: req.body?.enabled !== false,
            });
        } else {
            await createSpectatorChannel({
                guildId,
                channelId,
                label,
                position: Number.isFinite(position) ? position : 0,
            });
        }
        invalidateSpectatorConfig();
        res.json({ ok: true });
    } catch (error) {
        res.status(500).json({
            ok: false,
            error: "Could not save spectator channel.",
        });
    }
}
