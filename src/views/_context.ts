// Builds a surface-agnostic ViewContext from an Express request.
//
// Every page route's prelude today is the same three lines:
//
//     const session = resolveSessionFromRequest(req);
//     const sessionUser = buildSessionUser(session);
//     const showStaffNav = Boolean(session?.staffGuilds?.length);
//
// 232 of the 179 routable pages do some subset of that. It happens once here
// instead, and the loader receives the result rather than the request, so the
// same loader serves the HTML page and /api/view/<path>.

import type { Request } from "express";
import {
    buildSessionUser,
    resolveSessionFromRequest,
} from "@/services/AuthService/sessionStore";
import { readFunnelRequestContext } from "@/services/FunnelService";
import { extractVisitorFingerprint } from "@/community/bans";
import { getRequestRegion } from "@/community/bans";
import { getClientIp } from "@/community/request";
import { getBaseSiteUrl } from "@/utils/html";
import type { ViewContext } from "./_types";

const normalizeQuery = (
    query: Request["query"],
): ViewContext["query"] => {
    const out: ViewContext["query"] = {};
    for (const [key, value] of Object.entries(query ?? {})) {
        if (typeof value === "string") {
            out[key] = value;
            continue;
        }
        if (Array.isArray(value)) {
            // Express parses repeated keys into arrays and nested keys into
            // objects. A loader should never see an object, so only string
            // members survive.
            const strings = value.filter(
                (entry): entry is string => typeof entry === "string",
            );
            if (strings.length) out[key] = strings;
        }
    }
    return out;
};

/** Parses the Cookie header. Express's cookie-parser may not have run. */
const readCookies = (req: Request): Record<string, string> => {
    const out: Record<string, string> = {};
    const header = req.headers?.cookie;
    if (typeof header !== "string" || !header) return out;
    for (const part of header.split(";")) {
        const at = part.indexOf("=");
        if (at < 0) continue;
        const name = part.slice(0, at).trim();
        if (!name || name in out) continue;
        const raw = part.slice(at + 1).trim();
        try {
            out[name] = decodeURIComponent(raw);
        } catch {
            out[name] = raw;
        }
    }
    return out;
};

const normalizeParams = (
    params: Request["params"],
): ViewContext["params"] => {
    const out: ViewContext["params"] = {};
    for (const [key, value] of Object.entries(params ?? {})) {
        if (typeof value === "string") out[key] = value;
    }
    return out;
};

/** The visitor signals the security surfaces key on, read once. */
const readClientSignals = (req: Request): ViewContext["client"] => {
    const ip = getClientIp(req);
    const fingerprint = extractVisitorFingerprint(req, ip);
    return {
        ip,
        userAgent: fingerprint.userAgent ?? null,
        deviceId: fingerprint.deviceId ?? null,
        region: getRequestRegion(req) ?? null,
    };
};

export const buildViewContext = (
    req: Request,
    options: {
        surface?: ViewContext["surface"];
        /** Overrides req.path, used by the /api/view dispatcher. */
        path?: string;
        /** Overrides req.params, used by the /api/view dispatcher. */
        params?: Record<string, string | undefined>;
        /**
         * Overrides req.originalUrl. The /api/view dispatcher passes the PAGE
         * url it is standing in for, not its own, so a gate impression is
         * recorded against the path the visitor was actually refused.
         */
        originalUrl?: string;
    } = {},
): ViewContext => {
    const session = resolveSessionFromRequest(req);
    return {
        path: options.path ?? req.path,
        params: options.params ?? normalizeParams(req.params),
        query: normalizeQuery(req.query),
        session,
        sessionUser: buildSessionUser(session),
        showStaffNav: Boolean(session?.staffGuilds?.length),
        origin: getBaseSiteUrl(),
        growth: readFunnelRequestContext(req),
        client: readClientSignals(req),
        cookies: readCookies(req),
        originalUrl: options.originalUrl ?? req.originalUrl ?? req.path,
        surface: options.surface ?? "page",
    };
};

/** `new URL(path, origin)` without the throw, for canonical URLs in loaders. */
export const absoluteUrl = (ctx: ViewContext, path?: string) => {
    if (!path) return ctx.origin;
    try {
        return new URL(path, ctx.origin).toString();
    } catch {
        return ctx.origin;
    }
};

/** First value of a possibly-repeated query parameter. */
export const queryString = (
    ctx: ViewContext,
    key: string,
): string | undefined => {
    const value = ctx.query[key];
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return value[0];
    return undefined;
};
