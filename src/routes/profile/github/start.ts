import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { generateGitHubOAuthUrl } from "@/services/AuthService/github";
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
                  ? "/profile?github=linked#about"
                  : "/profile";
        const { state, url } = generateGitHubOAuthUrl(redirectTo, session?.id);
        res.cookie(getOAuthStateCookieName("github"), state, oauthStateCookieOptions(req));
        return res.redirect(url);
    } catch (error) {
        logError("GitHub OAuth start failed", error);
        return res.redirect(
            session
                ? "/profile?github=not_configured#about"
                : "/login?github=not_configured"
        );
    }
}
