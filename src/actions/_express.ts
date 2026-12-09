// Express adapters for the action layer.
//
// respondToPage reproduces today's page behaviour byte for byte: a success is a
// redirect, a hard refusal is JSON with its original status, a soft refusal is
// a redirect carrying ?error=. respondToApi answers the same action as JSON for
// the Next.js app. Both are thin on purpose — all judgement lives in the action.

import type { Request, Response } from "express";
import {
    isSameOriginSessionMutation,
    verifySessionMutationRequest,
} from "@/services/AuthService/csrf";
import type { WebSession } from "@/services/AuthService/sessionStore";
import {
    clearSessionCookieAllVariants,
    clearSessionCookieOptions,
    getOAuthStateCookieName,
    sessionCookieOptions,
} from "@/middleware/authSession";
import {
    getSessionCookieName,
    getSessionCookieValue,
} from "@/services/AuthService/sessionStore";
import { getClientIp } from "@/community/request";
import type {
    ActionContext,
    ActionCsrf,
    ActionEffect,
    ActionResult,
} from "./_types";

export const readActionBody = (req: Request): Record<string, unknown> =>
    (req.body ?? {}) as Record<string, unknown>;

export const readActionParams = (
    req: Request,
): Record<string, string | undefined> => {
    const out: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(req.params ?? {})) {
        if (typeof value === "string") out[key] = value;
    }
    return out;
};

export const readActionCsrf = (
    req: Request,
    sessionId: string | null,
): ActionCsrf => ({
    token: sessionId ? verifySessionMutationRequest(req, sessionId) : false,
    sameOrigin: isSameOriginSessionMutation(req),
});

export const readActionQuery = (
    req: Request,
): Record<string, string | undefined> => {
    const out: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(req.query ?? {})) {
        if (typeof value === "string") out[key] = value;
        else if (Array.isArray(value) && typeof value[0] === "string") {
            out[key] = value[0];
        }
    }
    return out;
};

export const buildActionContext = (
    req: Request,
    session: WebSession,
): ActionContext => ({
    session,
    params: readActionParams(req),
    body: readActionBody(req),
    query: readActionQuery(req),
    csrf: readActionCsrf(req, session.id),
    clientIp: getClientIp(req),
});

/** The same context for a flow that runs before a session exists. */
export const buildAnonymousActionContext = (
    req: Request,
    session: WebSession | null,
) => ({
    session,
    params: readActionParams(req),
    body: readActionBody(req),
    query: readActionQuery(req),
    csrf: readActionCsrf(req, session?.id ?? null),
    clientIp: getClientIp(req),
});

/**
 * Applies an action's cookie effects. Both surfaces call this, so a sign-in
 * through the form and a sign-in through the API issue the identical cookie —
 * which matters here specifically: duplicate vindevs_session variants (host-only
 * vs Domain=) are what caused the recurring infinite-logout loop, so the one
 * helper that clears every variant has to run on both paths.
 */
export const applyActionEffects = (
    effects: ActionEffect[] | undefined,
    req: Request,
    res: Response,
) => {
    for (const effect of effects ?? []) {
        if (effect.type === "clear-session") {
            clearSessionCookieAllVariants(req, res);
            // The in-flight OAuth state cookie goes with it; a stale one makes
            // the next sign-in attempt fail its state check.
            res.clearCookie(
                getOAuthStateCookieName(),
                clearSessionCookieOptions(req),
            );
            continue;
        }
        clearSessionCookieAllVariants(req, res);
        res.cookie(
            getSessionCookieName(),
            getSessionCookieValue(effect.sessionId),
            sessionCookieOptions(req),
        );
    }
};

const appendQuery = (target: string, key: string, value: string) => {
    const separator = target.includes("?") ? "&" : "?";
    return `${target}${separator}${key}=${encodeURIComponent(value)}`;
};

/**
 * Applies an action result the way the page routes do today. Returns false when
 * the result is a `rerender`, which only the page itself can produce — the
 * caller re-renders its form and is handed the message and values to do it.
 */
export const respondToPage = (
    result: ActionResult,
    req: Request,
    res: Response,
): result is Exclude<ActionResult, { kind: "rerender" }> => {
    if (result.ok) {
        applyActionEffects(result.effects, req, res);
        if (result.redirect) {
            res.redirect(result.redirectStatus ?? 302, result.redirect);
        } else {
            // No redirect asked for: these endpoints answered JSON before the
            // port and still do.
            res.json({ success: true, ...(result.data ?? {}) });
        }
        return true;
    }
    if (result.kind === "reject") {
        res.status(result.status).json({
            success: false,
            error: result.message,
            ...(result.data ?? {}),
        });
        return true;
    }
    if (result.kind === "invalid") {
        res.redirect(
            appendQuery(
                result.redirect,
                result.errorKey ?? "error",
                result.message,
            ),
        );
        return true;
    }
    return false;
};

export const respondToApi = (
    result: ActionResult,
    req: Request,
    res: Response,
) => {
    res.setHeader("Cache-Control", "no-store, private");
    if (result.ok) {
        applyActionEffects(result.effects, req, res);
        return res.status(result.status ?? 200).json({
            success: true,
            // The page surface follows this; the Next.js app decides whether to
            // navigate. Either way the server names the destination, so the
            // two surfaces cannot disagree about where a write lands.
            ...(result.redirect
                ? {
                      redirect: result.redirect,
                      // The caller has to know whether to navigate away from
                      // the app or route internally.
                      ...(result.external ? { external: true } : {}),
                  }
                : {}),
            ...(result.data ?? {}),
        });
    }
    const status =
        result.kind === "reject"
            ? result.status
            : result.kind === "rerender"
              ? result.status
              : (result.status ?? 400);
    return res.status(status).json({
        success: false,
        error: result.message,
        ...(result.kind === "reject" && result.data ? result.data : {}),
        ...(result.kind !== "reject" && result.values
            ? { values: result.values }
            : {}),
        ...(result.kind === "rerender" && result.fields
            ? { fields: result.fields }
            : {}),
    });
};
