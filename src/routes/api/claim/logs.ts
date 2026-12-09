import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { listClaimCodeRedemptionLogsForSuperuser } from "@/services/ClaimCodeService";
import { isSuperuser } from "@/services/ExperienceService";

export async function GET(req: Request, res: Response) {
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
            error: "Only superusers can view claim-code logs.",
        });
    }

    try {
        const requestedLimit =
            typeof req.query.limit === "string" ? Number(req.query.limit) : 100;
        const logs = await listClaimCodeRedemptionLogsForSuperuser(
            session.user.id,
            requestedLimit
        );
        return res.json({ success: true, logs });
    } catch (error: any) {
        return res.status(400).json({
            success: false,
            error: error?.message ?? "Unable to list claim-code logs.",
        });
    }
}
