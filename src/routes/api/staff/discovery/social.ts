import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    createSocial,
    deleteSocial,
    updateSocial,
    type SocialKind,
} from "@/services/DiscoveryService";

const str = (v: unknown, max = 200) =>
    typeof v === "string" ? v.trim().slice(0, max) : "";

// Accept links pasted without a scheme (e.g. "example.com/logo.png") by
// defaulting to https:// so they still save instead of being silently dropped.
const normalizeUrl = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return "";
    return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
};

const isHttpUrl = (value: string) => {
    try {
        const u = new URL(value);
        return u.protocol === "https:" || u.protocol === "http:";
    } catch {
        return false;
    }
};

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
            await deleteSocial(id);
            res.json({ ok: true });
            return;
        }

        const platform = str(req.body?.platform, 40);
        const label = str(req.body?.label, 60);
        const url = normalizeUrl(str(req.body?.url, 400));
        const handle = str(req.body?.handle, 60) || null;
        const kindRaw = str(req.body?.kind, 12).toUpperCase();
        const kind: SocialKind =
            kindRaw === "SPONSOR" ? "SPONSOR" : "SOCIAL";
        const metricLabel = str(req.body?.metricLabel, 30) || null;
        const metricValue = str(req.body?.metricValue, 30) || null;
        const accent = str(req.body?.accent, 24) || null;
        const description = str(req.body?.description, 400) || null;
        // Only keep image URLs that are valid http(s) links (guards img src).
        const httpOrNull = (value: string) => {
            const normalized = normalizeUrl(value);
            return normalized && isHttpUrl(normalized) ? normalized : null;
        };
        const avatarUrl = httpOrNull(str(req.body?.avatarUrl, 400));
        const bannerUrl = httpOrNull(str(req.body?.bannerUrl, 400));
        const position = Number.parseInt(
            String(req.body?.position ?? "0"),
            10
        );

        if (!platform || !label) {
            res.status(400).json({
                ok: false,
                error: "Platform and label are required.",
            });
            return;
        }
        if (!isHttpUrl(url)) {
            res.status(400).json({
                ok: false,
                error: "A valid http(s) URL is required.",
            });
            return;
        }

        if (action === "update") {
            const id = str(req.body?.id, 64);
            if (!id) {
                res.status(400).json({ ok: false, error: "id required." });
                return;
            }
            await updateSocial(id, {
                platform,
                label,
                url,
                handle,
                kind,
                metricLabel,
                metricValue,
                accent,
                description,
                avatarUrl,
                bannerUrl,
                position: Number.isFinite(position) ? position : 0,
                enabled: req.body?.enabled !== false,
            });
        } else {
            await createSocial({
                platform,
                label,
                url,
                handle,
                kind,
                metricLabel,
                metricValue,
                accent,
                description,
                avatarUrl,
                bannerUrl,
                position: Number.isFinite(position) ? position : 0,
            });
        }
        res.json({ ok: true });
    } catch (error) {
        res.status(500).json({
            ok: false,
            error: "Could not save social link.",
        });
    }
}
