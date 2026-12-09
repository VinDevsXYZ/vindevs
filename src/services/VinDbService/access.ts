import type { Request, Response } from "express";
import {
    resolveSessionFromRequest,
    type WebSession,
} from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";

export const requireVindbSuperuserSession = (
    req: Request,
    res: Response
): WebSession | null => {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
        return null;
    }

    if (!canManageVinDevsStaff(session.user.id)) {
        res.status(403).json({
            success: false,
            error: "Superuser access required.",
        });
        return null;
    }

    return session;
};
