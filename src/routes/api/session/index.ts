import type { Request, Response } from "express";
import {
    resolveSessionFromRequest,
    resolveStaffResumeRoute,
} from "@/services/AuthService/sessionStore";
import { createCsrfToken } from "@/services/AuthService/csrf";

const buildUserTag = (username: string, discriminator: string | null) =>
    discriminator && discriminator !== "0"
        ? `${username}#${discriminator}`
        : username;

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.json({
            authenticated: false,
        });
    }

    const { user } = session;
    return res.json({
        authenticated: true,
        csrfToken: createCsrfToken(session.id),
        staff: {
            pending: session.staffContextPending === true,
            ready: Boolean(
                session.staffAccess &&
                    (session.staffAccess.isSuperuser ||
                        session.staffAccess.departments.length > 0)
            ),
            guildCount: Array.isArray(session.staffGuilds)
                ? session.staffGuilds.length
                : 0,
            updatedAt: session.staffContextUpdatedAt ?? null,
            resumeRoute: resolveStaffResumeRoute(session, "/staff"),
        },
        user: {
            id: user.id,
            username: user.username,
            discriminator: user.discriminator,
            globalName: user.globalName,
            tag: buildUserTag(user.username, user.discriminator),
        },
    });
}
