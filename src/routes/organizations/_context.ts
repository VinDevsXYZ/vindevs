// The org HQ page shell's context loader: the shared access verdict in
// src/utils/orgGuard.ts, plus the error page only the HTML surface needs.
//
// OrgContext and evaluateOrgContext are re-exported so the ~20 existing import
// sites keep working while Phase 2 proceeds.

import type { Request, Response } from "express";
import {
    resolveSessionFromRequest,
    buildSessionUser,
    type WebSession,
} from "@/services/AuthService/sessionStore";
import {
    evaluateOrgContext,
    type OrgContext,
} from "@/utils/orgGuard";
import type { ViewResult } from "@/views/_types";
import { renderPage, escapeHtml } from "@/utils/render";
import { ORG_ASSET_VERSION } from "./_shell";

export { evaluateOrgContext };
export type { OrgContext };

const errorPage = (
    res: Response,
    session: WebSession,
    status: number,
    title: string,
    message: string,
) => {
    const sessionUser = buildSessionUser(session);
    res.status(status).send(
        renderPage({
            title,
            navActive: "/organizations",
            sessionUser,
            body: `<div style="max-width:560px;margin:12vh auto;padding:28px;text-align:center">
                <h1 style="margin:0 0 10px">${escapeHtml(title)}</h1>
                <p style="color:var(--text-muted);margin:0 0 20px">${escapeHtml(message)}</p>
                <a class="org-btn" href="/organizations">Back to organizations</a>
                <link rel="stylesheet" href="/ux/org-hq.css?v=${ORG_ASSET_VERSION}" />
            </div>`,
        }),
    );
};

/**
 * Resolve the org HQ context for a `[slug]` route, or send the appropriate
 * redirect / 404 / 403 response and return null. Owners always pass; everyone
 * else needs an active membership, invited, declined and suspended rows are
 * all treated as non-membership.
 */
export const loadOrgContext = async (
    req: Request,
    res: Response,
): Promise<OrgContext | null> => {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    const verdict = await evaluateOrgContext(
        session,
        String(req.params.slug ?? ""),
    );
    if (verdict.ok) return verdict.context;
    if (verdict.reason === "anonymous") {
        res.redirect(verdict.loginUrl);
        return null;
    }
    // session is non-null on every non-anonymous verdict.
    errorPage(
        res,
        session as WebSession,
        verdict.status,
        verdict.title,
        verdict.message,
    );
    return null;
};

/**
 * Applies an org view loader's non-`view` outcome. The fifteen org pages used
 * to get this from loadOrgContext; now the verdict arrives as data (so the
 * Next.js app gets the same one) and this turns it back into the identical
 * response.
 *
 * Returns true when it has answered and the caller must stop.
 */
export const respondOrgNonView = (
    result: ViewResult<unknown>,
    req: Request,
    res: Response,
): boolean => {
    if (result.kind === "redirect") {
        res.redirect(result.status ?? 302, result.location);
        return true;
    }
    if (result.kind === "error") {
        const session = resolveSessionFromRequest(req);
        if (!session) {
            res.status(result.status).send(result.message);
            return true;
        }
        errorPage(
            res,
            session,
            result.status,
            result.shell?.title ?? "No access",
            result.message,
        );
        return true;
    }
    return false;
};
