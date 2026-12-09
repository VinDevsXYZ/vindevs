import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    createXAccount,
    deleteXAccount,
    syncAllXAccounts,
    syncXAccountById,
} from "@/services/XFeedService";

const str = (value: unknown, max = 200) =>
    typeof value === "string" ? value.trim().slice(0, max) : "";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        res.status(401).json({ ok: false, error: "Login required." });
        return;
    }
    const superuser = canManageVinDevsStaff(session.user.id);
    const access = await resolveStaffAccessSnapshot(session.user.id).catch(
        () => null,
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
            await deleteXAccount(id);
            res.json({ ok: true });
            return;
        }

        if (action === "sync") {
            const id = str(req.body?.id, 64);
            if (id) {
                const synced = await syncXAccountById(id);
                res.json({ ok: true, synced });
                return;
            }
            const summary = await syncAllXAccounts();
            res.json({ ok: true, ...summary });
            return;
        }

        const label = str(req.body?.label, 60);
        const account = str(
            req.body?.account ?? req.body?.username ?? req.body?.url,
            400,
        );
        const accent = str(req.body?.accent, 24) || null;
        const position = Number.parseInt(String(req.body?.position ?? "0"), 10);
        if (!label) {
            res.status(400).json({
                ok: false,
                error: "A display label is required.",
            });
            return;
        }
        if (!account) {
            res.status(400).json({
                ok: false,
                error: "An X @username or profile URL is required.",
            });
            return;
        }

        const { synced } = await createXAccount({
            label,
            account,
            accent,
            position: Number.isFinite(position) ? position : 0,
        });
        res.json({ ok: true, synced });
    } catch (error) {
        res.status(400).json({
            ok: false,
            error:
                error instanceof Error
                    ? error.message
                    : "Could not save the X account.",
        });
    }
}
