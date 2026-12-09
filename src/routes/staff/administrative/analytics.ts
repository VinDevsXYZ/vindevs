import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    const access = session
        ? await resolveStaffAccessSnapshot(session.user.id)
        : null;
    const authorized = Boolean(
        session &&
        (canManageVinDevsStaff(session.user.id) ||
            (access && hasDepartment(access, "administration"))),
    );
    if (!authorized || !session)
        return res.status(403).send("Administrative access required.");
    return res.redirect(301, "/staff/vingrowth");
}
