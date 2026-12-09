import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    listUserNotifications,
    markUserNotificationsRead,
} from "@/services/UserNotificationService";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const limit = Number.parseInt(String(req.query.limit ?? "12"), 10);
    const data = await listUserNotifications(session.user.id, Number.isFinite(limit) ? limit : 12);
    return res.json({ success: true, ...data });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const ids = Array.isArray(req.body?.ids)
        ? req.body.ids.filter((id: unknown): id is string => typeof id === "string")
        : undefined;
    const data = await markUserNotificationsRead(session.user.id, ids);
    return res.json({ success: true, ...data });
}
