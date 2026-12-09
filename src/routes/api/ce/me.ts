/**
 * Your own CE data.
 *
 * GET returns everything Community Events holds about you as a downloadable
 * file. POST erases it. Both act only on the signed-in account, there is no
 * "on behalf of" parameter, so this endpoint cannot be pointed at anyone else.
 */

import type { Request, Response } from "express";
import { eraseCeData, exportCeData } from "@/services/CommunityEventsService";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { guardMember, handleCeError, ok } from "./_util";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Sign in to continue." });
    }

    try {
        const data = await exportCeData(session.user.id);
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.setHeader(
            "content-disposition",
            `attachment; filename="vindevs-community-events-${session.user.id}.json"`,
        );
        // Never cached: it is a personal data export, and an intermediary
        // holding a copy is exactly what this endpoint exists to avoid.
        res.setHeader("cache-control", "no-store");
        return res.send(JSON.stringify(data, null, 2));
    } catch (error) {
        return handleCeError(res, error, "export CE data");
    }
}

export async function POST(req: Request, res: Response) {
    const member = await guardMember(req, res);
    if (!member) return;

    try {
        const result = await eraseCeData(member.userId);
        return ok(res, {
            removed: result.removed,
            retained: result.retained,
            message: result.retained.length
                ? "Your CE data has been removed. A few records are kept for the reasons listed."
                : "Your CE data has been removed.",
        });
    } catch (error) {
        return handleCeError(res, error, "erase CE data");
    }
}
