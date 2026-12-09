import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { isFamilyModuleEnabled } from "@/services/FamilyService";
import { renderFamilyTreeImage } from "@/services/FamilyService/treeImage";
import { isSuperuser } from "@/services/ExperienceService";

const parseMode = (value: unknown) => {
    const raw = Array.isArray(value) ? value[0] : value;
    if (raw === "blood" || raw === "full" || raw === "summary") return raw;
    return "summary";
};

const parseDepth = (value: unknown) => {
    const raw = Array.isArray(value) ? value[0] : value;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return 3;
    return Math.max(1, Math.min(6, Math.floor(parsed)));
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).send("Authentication required.");
    }

    const enabled = await isFamilyModuleEnabled();
    if (!enabled) {
        return res.status(404).send("Not found.");
    }

    const mode = parseMode(req.query.mode);
    const depth = parseDepth(req.query.depth);
    const requestedUserId = Array.isArray(req.query.userId)
        ? req.query.userId[0]
        : req.query.userId;
    const targetUserId =
        typeof requestedUserId === "string" &&
        requestedUserId.length > 0 &&
        isSuperuser(session.user.id)
            ? requestedUserId
            : session.user.id;

    const image = await renderFamilyTreeImage({
        userId: targetUserId,
        mode,
        depth,
    });
    if (!image) {
        return res.status(404).send("No family tree available.");
    }

    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "private, max-age=120");
    return res.end(image.buffer);
}
