import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    canReviewAppeals,
    listAppeals,
    normalizeAppealActionType,
    normalizeAppealStatus,
    reviewAppeal,
} from "@/services/AppealService";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    if (!(await canReviewAppeals(session.user.id))) {
        return res
            .status(403)
            .json({ success: false, error: "Appeal review access required." });
    }

    const status = normalizeAppealStatus(req.query.status);
    const actionType = normalizeAppealActionType(req.query.actionType);
    const guildId =
        typeof req.query.guildId === "string" && req.query.guildId.trim().length
            ? req.query.guildId.trim()
            : null;
    const limit =
        typeof req.query.limit === "string" ? Number(req.query.limit) : undefined;

    const appeals = await listAppeals({
        status,
        actionType,
        guildId,
        limit,
    });

    return res.json({ success: true, appeals });
}

export async function PATCH(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    if (!(await canReviewAppeals(session.user.id))) {
        return res
            .status(403)
            .json({ success: false, error: "Appeal review access required." });
    }

    const appealId =
        typeof req.body?.appealId === "string" ? req.body.appealId.trim() : "";
    const status = normalizeAppealStatus(req.body?.status);
    const note =
        typeof req.body?.note === "string" ? req.body.note.trim() : "";

    if (!appealId || !status) {
        return res.status(400).json({
            success: false,
            error: "appealId and a valid status are required.",
        });
    }

    let appeal;
    try {
        appeal = await reviewAppeal({
            appealId,
            reviewerId: session.user.id,
            status,
            note,
        });
    } catch (error) {
        console.error("Failed to review appeal:", error);
        return res.status(409).json({
            success: false,
            error:
                error instanceof Error
                    ? error.message
                    : "Failed to apply the appeal decision.",
        });
    }

    if (!appeal) {
        return res
            .status(404)
            .json({ success: false, error: "Appeal not found." });
    }

    return res.json({ success: true, appeal });
}
