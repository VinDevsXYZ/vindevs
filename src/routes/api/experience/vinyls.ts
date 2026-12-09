import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { convertVinylsToVinTokens } from "@/services/ExperienceService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const amountRaw =
        typeof req.body?.amount === "string" || typeof req.body?.amount === "number"
            ? Number(req.body.amount)
            : NaN;

    if (!Number.isFinite(amountRaw) || amountRaw <= 0) {
        return res.status(400).json({
            success: false,
            error: "Provide a positive Vinyls amount to convert.",
        });
    }

    try {
        const result = await convertVinylsToVinTokens(
            session.user.id,
            amountRaw
        );
        return res.json({
            success: true,
            ...result,
        });
    } catch (error: any) {
        return res.status(400).json({
            success: false,
            error: error?.message ?? "Unable to convert Vinyls right now.",
        });
    }
}
