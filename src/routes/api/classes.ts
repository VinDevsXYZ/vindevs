import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    cancelClass,
    createClass,
    deleteClass,
    endClass,
    isClassHost,
    startClass,
    submitClassRating,
    updateClass,
    getClass,
} from "@/services/ClassScheduleService";

const str = (v: unknown, max = 400) =>
    typeof v === "string" ? v.trim().slice(0, max) : "";

const intOrNull = (v: unknown, max = 9999) => {
    if (typeof v === "number" && Number.isFinite(v)) return Math.max(1, Math.min(Math.trunc(v), max));
    if (typeof v === "string" && v.trim().length) {
        const n = Number(v);
        if (Number.isFinite(n)) return Math.max(1, Math.min(Math.trunc(n), max));
    }
    return null;
};

const parseDate = (value: unknown): Date | null => {
    if (typeof value !== "string" || !value.trim().length) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        res.status(401).json({ ok: false, error: "Login required." });
        return;
    }
    const action = str(req.body?.action, 16) || "create";
    const isRatingAction = action === "rate";

    if (!isRatingAction && !(await isClassHost(session.user.id))) {
        res.status(403).json({ ok: false, error: "Class host access required." });
        return;
    }

    try {
        if (isRatingAction) {
            const id = str(req.body?.id, 64);
            const score = intOrNull(req.body?.score, 5);
            if (!id || !score) {
                res.status(400).json({ ok: false, error: "Class and rating are required." });
                return;
            }
            const result = await submitClassRating({
                classSessionId: id,
                raterId: session.user.id,
                score,
                feedback: str(req.body?.feedback, 1000) || null,
            });
            res.json({ ok: true, summary: result.summary });
            return;
        }

        if (action === "create") {
            const title = str(req.body?.title, 120);
            const startsAt = parseDate(req.body?.startsAt);
            if (!title || !startsAt) {
                res.status(400).json({ ok: false, error: "Title and start time are required." });
                return;
            }
            const visibility =
                str(req.body?.visibility, 12).toUpperCase() === "STAFF" ? "STAFF" : "PUBLIC";
            const locationKindRaw = str(req.body?.locationKind, 16).toUpperCase();
            const locationKind = ["DISCORD", "VOICE", "STAGE", "EXTERNAL"].includes(locationKindRaw)
                ? locationKindRaw
                : "DISCORD";
            const durationMin = intOrNull(req.body?.durationMin, 600);
            const endsAt = durationMin
                ? new Date(startsAt.getTime() + durationMin * 60_000)
                : null;
            const created = await createClass({
                title,
                summary: str(req.body?.summary, 500) || null,
                topic: str(req.body?.topic, 80) || null,
                hostId: session.user.id,
                hostName: session.user.username ?? null,
                hostGuildId: str(req.body?.hostGuildId, 32) || null,
                startsAt,
                endsAt,
                durationMin,
                locationKind,
                locationRef: str(req.body?.locationRef, 400) || null,
                capacity: intOrNull(req.body?.capacity, 999),
                visibility,
            });
            res.json({ ok: true, id: created.id });
            return;
        }

        const id = str(req.body?.id, 64);
        if (!id) {
            res.status(400).json({ ok: false, error: "id required." });
            return;
        }

        if (action === "start") {
            await startClass(id);
        } else if (action === "end") {
            await endClass(id);
        } else if (action === "cancel") {
            await cancelClass(id);
        } else if (action === "delete") {
            await deleteClass(id);
        } else if (action === "update") {
            const patch: Record<string, unknown> = {};
            if (typeof req.body?.title === "string") patch.title = str(req.body.title, 120);
            if (typeof req.body?.summary === "string") patch.summary = str(req.body.summary, 500);
            if (typeof req.body?.notes === "string") patch.notes = str(req.body.notes, 4000);
            const startsAt = parseDate(req.body?.startsAt);
            if (startsAt) patch.startsAt = startsAt;
            const visibilityRaw = str(req.body?.visibility, 12).toUpperCase();
            if (visibilityRaw === "PUBLIC" || visibilityRaw === "STAFF") {
                patch.visibility = visibilityRaw;
            }
            await updateClass(id, patch as any);
        } else if (action === "get") {
            const c = await getClass(id);
            res.json({ ok: true, class: c });
            return;
        } else {
            res.status(400).json({ ok: false, error: "Unknown action." });
            return;
        }
        res.json({ ok: true });
    } catch (error) {
        console.error("[api/classes] failed:", error);
        res.status(500).json({ ok: false, error: "Request failed." });
    }
}
