import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    createNews,
    deleteNews,
    newsSourceUrl,
    publishNews,
    updateNews,
    type NewsCategory,
} from "@/services/DiscoveryService";

const str = (v: unknown, max = 200) =>
    typeof v === "string" ? v.trim().slice(0, max) : "";

// The highlights textarea holds one bullet per line. Each line may optionally
// use "Heading :: description" to render a bold heading plus supporting copy on
// the home hub announcement block.
const parseHighlights = (v: unknown): string[] =>
    typeof v === "string"
        ? v
              .split(/\r?\n/)
              .map((line) => line.trim().slice(0, 200))
              .filter((line) => line.length > 0)
              .slice(0, 8)
        : [];

const CATEGORIES: NewsCategory[] = ["NEWS", "UPDATE", "EVENT"];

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
        if (action === "delete" || action === "publish") {
            const id = str(req.body?.id, 64);
            if (!id) {
                res.status(400).json({ ok: false, error: "id required." });
                return;
            }
            if (action === "delete") await deleteNews(id);
            else await publishNews(id);
            res.json({ ok: true });
            return;
        }

        const title = str(req.body?.title, 140);
        const bodyText = str(req.body?.body, 4000);
        const highlights = parseHighlights(req.body?.highlights);
        const categoryRaw = str(req.body?.category, 16).toUpperCase();
        const category: NewsCategory = (
            CATEGORIES as string[]
        ).includes(categoryRaw)
            ? (categoryRaw as NewsCategory)
            : "NEWS";
        const pinned = req.body?.pinned === true || req.body?.pinned === "true";
        const published = req.body?.published !== false &&
            req.body?.published !== "false";

        const sourceProvided = "sourceName" in (req.body ?? {}) || "sourceUrl" in (req.body ?? {});
        const sourceName = str(req.body?.sourceName, 100);
        const sourceInput = str(req.body?.sourceUrl, 1000);
        const sourceUrl = sourceInput ? newsSourceUrl(sourceInput) : null;
        if ((sourceName || sourceInput) && (!sourceName || !sourceUrl)) {
            res.status(400).json({
                ok: false,
                error: "Enter both a source name and an HTTPS link to the original update.",
            });
            return;
        }

        if (!title || !bodyText) {
            res.status(400).json({
                ok: false,
                error: "Title and body are required.",
            });
            return;
        }

        if (action === "update") {
            const id = str(req.body?.id, 64);
            if (!id) {
                res.status(400).json({ ok: false, error: "id required." });
                return;
            }
            await updateNews(id, {
                title,
                body: bodyText,
                highlights,
                category,
                pinned,
                ...(published ? {} : { published: false }),
                ...(sourceProvided ? { sourceName: sourceName || null, sourceUrl } : {}),
            });
            if (published) await publishNews(id);
        } else {
            await createNews({
                title,
                body: bodyText,
                highlights,
                category,
                pinned,
                published,
                authorId: session.user.id,
                sourceName: sourceName || null,
                sourceUrl,
            });
        }
        res.json({ ok: true });
    } catch (error) {
        res.status(500).json({
            ok: false,
            error: "Could not save announcement.",
        });
    }
}
