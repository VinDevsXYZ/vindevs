import type { Request, Response } from "express";
import { generateDiscordOAuthUrl } from "@/services/AuthService/discord";
import {
    getOAuthStateCookieName,
    oauthStateCookieOptions,
} from "@/middleware/authSession";

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const redirectTo =
        typeof req.query.redirect === "string"
            ? req.query.redirect
            : typeof req.query.next === "string"
                ? req.query.next
                : null;
    const { state, url } = generateDiscordOAuthUrl(redirectTo);
    res.cookie(getOAuthStateCookieName(), state, oauthStateCookieOptions(req));
    return res.redirect(url);
}
