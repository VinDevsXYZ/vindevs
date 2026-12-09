import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { adjustVinTokens, isSuperuser } from "@/services/ExperienceService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    if (!isSuperuser(session.user.id)) {
        return res.status(403).json({
            success: false,
            error: "Only superusers can change VinTokens.",
        });
    }

    const targetUserId =
        typeof req.body?.targetUserId === "string" ? req.body.targetUserId : null;
    const amountRaw =
        typeof req.body?.amount === "string" || typeof req.body?.amount === "number"
            ? Number(req.body.amount)
            : NaN;
    const direction =
        typeof req.body?.direction === "string" ? req.body.direction : "add";

    if (!targetUserId) {
        return res.status(400).json({
            success: false,
            error: "Provide a target user id.",
        });
    }

    if (!Number.isFinite(amountRaw) || amountRaw === 0) {
        return res.status(400).json({
            success: false,
            error: "Provide a non-zero amount to add or remove.",
        });
    }

    const signedDelta =
        direction === "remove" || direction === "subtract"
            ? -Math.abs(Math.trunc(amountRaw))
            : Math.abs(Math.trunc(amountRaw));

    try {
        const result = await adjustVinTokens(
            session.user.id,
            targetUserId,
            signedDelta
        );
        return res.json({
            success: true,
            vinTokens: result.vinTokens,
        });
    } catch (error: any) {
        const message = error?.message ?? "Unable to adjust VinTokens.";
        const status = message.toLowerCase().includes("superuser") ? 403 : 400;
        return res.status(status).json({
            success: false,
            error: message,
        });
    }
}
