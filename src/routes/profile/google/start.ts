import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { generateGoogleOAuthUrl } from "@/services/AuthService/google";
import {
    getOAuthStateCookieName,
    oauthStateCookieOptions,
} from "@/middleware/authSession";
import { logError } from "@/utils/logger";

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);

    try {
        const redirectTo =
            typeof req.query.redirect === "string"
                ? req.query.redirect
                : session
                  ? "/profile?google=linked#about"
                  : "/profile";
        const { state, url } = generateGoogleOAuthUrl(redirectTo, session?.id);
        res.cookie(getOAuthStateCookieName("google"), state, oauthStateCookieOptions(req));
        return res.redirect(url);
    } catch (error) {
        logError("Google OAuth start failed", error);
        return res.redirect(
            session
                ? "/profile?google=not_configured#about"
                : "/login?google=not_configured"
        );
    }
}
