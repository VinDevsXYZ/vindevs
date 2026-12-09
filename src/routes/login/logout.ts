import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    clearSessionCookieAllVariants,
    clearSessionCookieOptions,
    getOAuthStateCookieName,
} from "@/middleware/authSession";
import {
    buildAnonymousActionContext,
    respondToPage,
} from "@/actions/_express";
import { signOut } from "@/actions/auth/signOut";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        clearSessionCookieAllVariants(req, res);
        res.clearCookie(getOAuthStateCookieName(), clearSessionCookieOptions(req));
        return res.redirect("/login");
    }

    res.setHeader("Cache-Control", "no-store, private");
    return res.redirect("/login?logout=1");
}

export async function POST(req: Request, res: Response) {
    // src/actions/auth/signOut.ts owns the CSRF check, the session revocation
    // and the cookie clearing; /api/auth/logout calls the same action.
    respondToPage(
        await signOut(
            buildAnonymousActionContext(req, resolveSessionFromRequest(req)),
        ),
        req,
        res,
    );
}
