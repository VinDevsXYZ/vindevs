import crypto from "crypto";
import type { Request } from "express";

const CSRF_PREFIX = "csrf:v1:";
const CSRF_TTL_MS = 60 * 60 * 1000;
const CSRF_SECRET_SALT = "vindevs:csrf:v1";
let cachedSecret: Buffer | null = null;

type CsrfPayload = {
    sessionId: string;
    nonce: string;
    expiresAt: number;
};

const getSecret = () => {
    if (cachedSecret) return cachedSecret;
    const secret = process.env.WEB_SESSION_SECRET;
    if (!secret) {
        throw new Error("WEB_SESSION_SECRET is required for CSRF protection.");
    }
    cachedSecret = crypto.scryptSync(secret, CSRF_SECRET_SALT, 32);
    return cachedSecret;
};

const sign = (value: string) =>
    crypto.createHmac("sha256", getSecret()).update(value).digest("base64url");

const signaturesMatch = (left: string, right: string) =>
    left.length === right.length &&
    crypto.timingSafeEqual(Buffer.from(left), Buffer.from(right));

const encodePayload = (payload: CsrfPayload) =>
    Buffer.from(JSON.stringify(payload)).toString("base64url");

const decodePayload = (value: string): CsrfPayload | null => {
    try {
        const decoded = JSON.parse(
            Buffer.from(value, "base64url").toString("utf8")
        ) as Partial<CsrfPayload>;
        if (
            typeof decoded.sessionId !== "string" ||
            typeof decoded.nonce !== "string" ||
            typeof decoded.expiresAt !== "number"
        ) {
            return null;
        }
        return {
            sessionId: decoded.sessionId,
            nonce: decoded.nonce,
            expiresAt: decoded.expiresAt,
        };
    } catch {
        return null;
    }
};

export const createCsrfToken = (sessionId: string, now = Date.now()) => {
    const payload = encodePayload({
        sessionId,
        nonce: crypto.randomBytes(16).toString("base64url"),
        expiresAt: now + CSRF_TTL_MS,
    });
    return `${CSRF_PREFIX}${payload}.${sign(payload)}`;
};

export const verifyCsrfToken = (
    sessionId: string | null | undefined,
    token: string | null | undefined,
    now = Date.now()
) => {
    if (!sessionId || !token?.startsWith(CSRF_PREFIX)) return false;
    const unsigned = token.slice(CSRF_PREFIX.length);
    const separator = unsigned.lastIndexOf(".");
    if (separator < 0) return false;

    const payload = unsigned.slice(0, separator);
    const signature = unsigned.slice(separator + 1);
    if (!signaturesMatch(sign(payload), signature)) return false;

    const decoded = decodePayload(payload);
    return Boolean(
        decoded &&
            decoded.sessionId === sessionId &&
            decoded.expiresAt >= now
    );
};

/**
 * Constrain a caller-supplied redirect target to this site.
 *
 * Only a plain absolute path survives. "//evil.com" is protocol-relative, and
 * browsers normalize the backslash in "/\evil.com" into the same thing, so a
 * bare `startsWith("/")` test is an open redirect.
 */
export const safeInternalRedirect = <Fallback extends string | null>(
    value: unknown,
    fallback: Fallback
): string | Fallback =>
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.includes("\\")
        ? value
        : fallback;

const firstHeader = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value;

const normalizeOrigin = (value: string | null | undefined) => {
    if (!value) return null;
    try {
        const parsed = new URL(value);
        return parsed.origin;
    } catch {
        return null;
    }
};

const configuredOrigins = () =>
    new Set(
        [process.env.WEB_BASEURL, process.env.API_BASEURL]
            .map((value) => normalizeOrigin(value))
            .filter((value): value is string => Boolean(value))
    );

const requestOrigin = (req: Request) => {
    const origin = normalizeOrigin(firstHeader(req.headers.origin));
    if (origin) return origin;

    const referer = firstHeader(req.headers.referer);
    if (referer) {
        try {
            return new URL(referer).origin;
        } catch {
            return null;
        }
    }
    return null;
};

export const isSameOriginSessionMutation = (req: Request) => {
    const origin = requestOrigin(req);
    if (!origin) return false;

    const trustedOrigins = configuredOrigins();
    if (trustedOrigins.has(origin)) return true;

    // Standard browser CSRF defense: the request is same-origin when the
    // browser-set Origin/Referer matches the host the request actually
    // arrived at (X-Forwarded-* aware). A cross-site attacker's browser sends
    // the attacker's origin, which can never match the victim host. This also
    // keeps apex + www variants working when WEB_BASEURL names only one of
    // them, previously every tokenless POST from the other variant 403'd
    // with "Invalid authenticated request.".
    const host = (
        firstHeader(req.headers["x-forwarded-host"]) ??
        req.headers.host ??
        ""
    )
        .split(",")[0]
        ?.trim();
    const proto =
        (firstHeader(req.headers["x-forwarded-proto"]) ?? req.protocol ?? "https")
            .split(",")[0]
            ?.trim() || "https";
    if (host && normalizeOrigin(`${proto}://${host}`) === origin) {
        return true;
    }

    return false;
};

export const readCsrfTokenFromRequest = (req: Request) => {
    const headerToken = firstHeader(req.headers["x-csrf-token"]);
    if (typeof headerToken === "string" && headerToken.trim()) {
        return headerToken.trim();
    }

    const body = req.body as Record<string, unknown> | undefined;
    const bodyToken = body?._csrf ?? body?.csrfToken;
    return typeof bodyToken === "string" && bodyToken.trim()
        ? bodyToken.trim()
        : null;
};

export const verifySessionMutationRequest = (
    req: Request,
    sessionId: string | null | undefined
) =>
    verifyCsrfToken(sessionId, readCsrfTokenFromRequest(req)) ||
    isSameOriginSessionMutation(req);
