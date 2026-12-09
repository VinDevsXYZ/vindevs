import type { Express, NextFunction, Request, Response } from "express";
import Configuration from "@/Configuration";
import { refreshDiscordToken } from "@/services/AuthService/discord";
import {
    countSessionCookiesInRequest,
    createSession,
    deleteSession,
    getSessionCookieName,
    getSessionCookieValue,
    renewSession,
    resolveSessionFromRequest,
    restoreSessionFromRequest,
    SESSION_DURATION_MS,
    updateSessionOrgContext,
    updateSessionTokens,
} from "@/services/AuthService/sessionStore";
import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import {
    type ActiveLocalTestProfile,
    buildLocalTestStaffAccess,
    isLocalTestSessionToken,
    LOCAL_TEST_PROFILE_COOKIE,
    localTestAccessTokenForProfile,
    localTestSwitcherStatePayload,
    localTestUserIdForProfile,
    localTestUsernameForProfile,
    normalizeLocalTestProfileSelection,
    resolveActiveLocalTestProfile,
    serializeLocalTestProfile,
    syncLocalTestStaffOverride,
} from "@/services/AuthService/localTestProfiles";
import { logError, logWarn } from "@/utils/logger";

const ACCESS_TOKEN_REFRESH_WINDOW_MS = 5 * 60 * 1000;
const TOKEN_REFRESH_RETRY_MS = 5 * 60 * 1000;
const OAUTH_STATE_COOKIE = "vindevs_oauth_state";
const SESSION_MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
type OAuthStateProvider = "discord" | "google" | "github";
const refreshJobs = new Map<string, Promise<void>>();
const lastRefreshAttempts = new Map<string, number>();

const isTruthyEnv = (value: string | undefined) =>
    /^(1|true|yes|on)$/i.test(value ?? "");

const shouldUseLocalTestSession = () =>
    process.env.NODE_ENV === "development" &&
    isTruthyEnv(process.env.LOCAL_TEST_DISABLE_AUTH);

const appendRequestCookie = (req: Request, name: string, value: string) => {
    const serialized = `${name}=${value}`;
    req.headers.cookie = req.headers.cookie
        ? `${req.headers.cookie}; ${serialized}`
        : serialized;
};

const requestUsesHttps = (req?: Request) => {
    if (!req) {
        return Configuration.webApp.baseUrl.startsWith("https://");
    }

    if (req.secure === true) {
        return true;
    }

    const forwardedProto = req.headers["x-forwarded-proto"];
    const values = Array.isArray(forwardedProto)
        ? forwardedProto
        : typeof forwardedProto === "string"
          ? forwardedProto.split(",")
          : [];

    return values.some((value) => value.trim().toLowerCase() === "https");
};

const isLocalHostname = (hostname: string) =>
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) ||
    hostname.includes(":");

const normalizeHostname = (value: string | null | undefined) => {
    if (!value) return null;
    const raw = value.split(",")[0]?.trim().toLowerCase();
    if (!raw) return null;
    const withoutPort = raw.startsWith("[")
        ? raw.slice(1, raw.indexOf("]"))
        : raw.split(":")[0];
    return withoutPort || null;
};

const hostnameFromUrl = (value: string | null | undefined) => {
    if (!value) return null;
    try {
        return normalizeHostname(new URL(value).hostname);
    } catch {
        return null;
    }
};

const deriveParentCookieDomain = (hostname: string | null | undefined) => {
    if (!hostname || isLocalHostname(hostname)) return null;
    const parts = hostname.split(".").filter(Boolean);
    if (parts.length < 2) return null;
    return parts.slice(-2).join(".");
};

const configuredCookieDomain = () => {
    const configured = normalizeHostname(Configuration.webApp.cookieDomain);
    if (configured && !isLocalHostname(configured)) {
        return configured.replace(/^\./, "");
    }

    const baseHost = hostnameFromUrl(Configuration.webApp.baseUrl);
    if (!baseHost?.startsWith("www.")) {
        return null;
    }
    return deriveParentCookieDomain(baseHost);
};

const requestHostname = (req?: Request) =>
    normalizeHostname(
        (Array.isArray(req?.headers["x-forwarded-host"])
            ? req?.headers["x-forwarded-host"][0]
            : req?.headers["x-forwarded-host"]) ?? req?.headers.host,
    );

const cookieDomainForRequest = (req?: Request) => {
    const domain = configuredCookieDomain();
    if (!domain) return undefined;

    const host =
        requestHostname(req) ?? hostnameFromUrl(Configuration.webApp.baseUrl);
    if (!host) return undefined;

    return host === domain || host.endsWith(`.${domain}`) ? domain : undefined;
};

const createLocalTestSession = async (
    req: Request,
    res: Response,
    profile: ActiveLocalTestProfile,
) => {
    const userId = localTestUserIdForProfile(profile);
    if (!userId) return null;
    const username = localTestUsernameForProfile(profile);
    const session = await createSession({
        user: {
            id: userId,
            username,
            avatar: null,
            discriminator: null,
            globalName: username,
        },
        guilds: [],
        staffGuilds: [],
        accessToken: localTestAccessTokenForProfile(profile),
        refreshToken: "",
        accessTokenExpires: Date.now() + SESSION_DURATION_MS,
        authProvider: "discord",
        staffAccess: buildLocalTestStaffAccess(profile, userId),
        staffContextUpdatedAt: Date.now(),
        staffContextPending: false,
    });
    const cookieValue = getSessionCookieValue(session.id);
    appendRequestCookie(req, getSessionCookieName(), cookieValue);
    res.cookie(getSessionCookieName(), cookieValue, sessionCookieOptions(req));
    return session;
};

export const sessionCookieOptions = (req?: Request) => ({
    httpOnly: true,
    secure: requestUsesHttps(req),
    sameSite: "lax" as const,
    path: "/",
    domain: cookieDomainForRequest(req),
    maxAge: SESSION_DURATION_MS,
});

export const clearSessionCookieOptions = (req?: Request) => {
    const { maxAge: _maxAge, ...options } = sessionCookieOptions(req);
    return options;
};

/**
 * Clears every variant of the session cookie the browser may hold. Cookies
 * set before the parent-domain change were host-only; the current ones carry
 * Domain=<parent>. Both variants coexist as SEPARATE cookies, and a stale
 * one shadows the live one on read (browsers send the oldest first), which
 * is what caused the login → instant logout loop. Callers that set a fresh
 * session cookie should call this first so exactly one variant survives.
 */
export const clearSessionCookieAllVariants = (req: Request, res: Response) => {
    const name = getSessionCookieName();
    const options = clearSessionCookieOptions(req);
    res.clearCookie(name, { ...options, domain: undefined });
    if (options.domain) {
        res.clearCookie(name, options);
    }
};

export const oauthStateCookieOptions = (req?: Request) => ({
    ...clearSessionCookieOptions(req),
    maxAge: 10 * 60 * 1000,
});

export const getOAuthStateCookieName = (provider?: OAuthStateProvider) =>
    provider && provider !== "discord"
        ? `${OAUTH_STATE_COOKIE}_${provider}`
        : OAUTH_STATE_COOKIE;

// Collects EVERY value for a cookie name; cookie.parse() would surface only
// the first occurrence, and duplicate host-only/domain variants are exactly
// the failure mode we need to survive here.
const cookieValuesFromRequest = (req: Request, name: string) => {
    if (!req.headers.cookie) return [];
    const values: string[] = [];
    for (const part of req.headers.cookie.split(";")) {
        const separator = part.indexOf("=");
        if (separator < 0) continue;
        if (part.slice(0, separator).trim() !== name) continue;
        values.push(part.slice(separator + 1).trim());
    }
    return values;
};

export const matchesOAuthStateCookie = (
    req: Request,
    state: string | null | undefined,
    provider?: OAuthStateProvider,
) => {
    if (!state || !req.headers.cookie) return false;
    const providerCookie = getOAuthStateCookieName(provider);
    if (cookieValuesFromRequest(req, providerCookie).includes(state)) {
        return true;
    }
    return (
        providerCookie !== OAUTH_STATE_COOKIE &&
        cookieValuesFromRequest(req, OAUTH_STATE_COOKIE).includes(state)
    );
};

const refreshSessionAccessToken = async (sessionId: string) => {
    const existing = refreshJobs.get(sessionId);
    if (existing) return existing;

    const job = (async () => {
        const session = renewSession(sessionId);
        if (
            !session?.refreshToken ||
            session.authProvider !== "discord" ||
            session.accessTokenExpires - Date.now() >
                ACCESS_TOKEN_REFRESH_WINDOW_MS
        ) {
            return;
        }

        const lastAttempt = lastRefreshAttempts.get(sessionId) ?? 0;
        if (Date.now() - lastAttempt < TOKEN_REFRESH_RETRY_MS) {
            return;
        }
        lastRefreshAttempts.set(sessionId, Date.now());

        const token = await refreshDiscordToken(session.refreshToken);
        updateSessionTokens(session.id, {
            accessToken: token.access_token,
            refreshToken: token.refresh_token,
            accessTokenExpires: Date.now() + token.expires_in * 1000,
        });
        lastRefreshAttempts.delete(sessionId);
    })()
        .catch((error) => {
            logError("Failed to refresh Discord web session token", error);
        })
        .finally(() => {
            refreshJobs.delete(sessionId);
        });

    refreshJobs.set(sessionId, job);
    return job;
};

const restoreAuthenticationSession = async (
    req: Request,
    res: Response,
    next: NextFunction,
) => {
    try {
        let session = await restoreSessionFromRequest(req);
        if (shouldUseLocalTestSession()) {
            const profile = resolveActiveLocalTestProfile(req);
            // Guards resolve staff access fresh by user id; keep the synthetic
            // staff override in sync with the cookie (survives restarts).
            syncLocalTestStaffOverride(profile);
            if (
                session &&
                isLocalTestSessionToken(session.accessToken) &&
                session.accessToken !== localTestAccessTokenForProfile(profile)
            ) {
                // Profile switched (or set to visitor): drop the stale test
                // session. Real logins are never touched.
                deleteSession(session.id);
                clearSessionCookieAllVariants(req, res);
                session = null;
            }
            if (!session) {
                session = await createLocalTestSession(req, res, profile);
            }
        }
        // Duplicate session cookies (host-only + domain-scoped variants)
        // shadow each other and cause the login → instant logout loop:
        // collapse them back to the single canonical cookie.
        const hasDuplicateSessionCookies =
            countSessionCookiesInRequest(req) > 1;
        if (session) {
            if (session.orgMemberships === undefined) {
                const { buildOrgMembershipsSnapshot } = await import(
                    "@/services/OrganizationService/organizations"
                );
                const memberships = await buildOrgMembershipsSnapshot(
                    session.user.id,
                ).catch(() => []);
                if (session.orgMemberships === undefined) {
                    updateSessionOrgContext(session.id, memberships);
                }
            }
            renewSession(session.id);
            if (hasDuplicateSessionCookies) {
                clearSessionCookieAllVariants(req, res);
            }
            res.cookie(
                getSessionCookieName(),
                getSessionCookieValue(session.id),
                sessionCookieOptions(req),
            );
            void refreshSessionAccessToken(session.id);
        } else if (hasDuplicateSessionCookies) {
            clearSessionCookieAllVariants(req, res);
        }
        next();
    } catch (error) {
        next(error);
    }
};

const enforceAuthenticatedMutationProtection = (
    req: Request,
    res: Response,
    next: NextFunction,
) => {
    if (!SESSION_MUTATION_METHODS.has(req.method.toUpperCase())) {
        next();
        return;
    }

    const session = resolveSessionFromRequest(req);
    if (!session) {
        next();
        return;
    }

    if (verifySessionMutationRequest(req, session.id)) {
        next();
        return;
    }

    logWarn("Blocked authenticated mutation with invalid CSRF context", {
        method: req.method,
        path: req.originalUrl,
        userId: session.user.id,
    });
    res.status(403).json({
        success: false,
        error: "Invalid authenticated request.",
    });
};

const sanitizeLocalTestNextTarget = (value: unknown) =>
    typeof value === "string" && value.startsWith("/") && !value.startsWith("//")
        ? value
        : "/";

const localTestProfileCookieOptions = (req: Request) => ({
    httpOnly: true,
    secure: requestUsesHttps(req),
    sameSite: "lax" as const,
    path: "/",
    maxAge: 30 * 24 * 60 * 60 * 1000,
});

// Dev-only testing-mode endpoints (registered before the file router).
// GET /__local-test/state , active profile + catalog for the switcher UI.
// GET /__local-test/switch, set the profile cookie, drop the current test
// session, and bounce back so the next request builds the new identity.
const installLocalTestProfileRoutes = (app: Express) => {
    app.get("/__local-test/state", (req: Request, res: Response) => {
        if (!shouldUseLocalTestSession()) {
            res.status(404).json({ success: false });
            return;
        }
        res.setHeader("Cache-Control", "no-store, private");
        res.json(
            localTestSwitcherStatePayload(resolveActiveLocalTestProfile(req)),
        );
    });

    app.get(
        "/__local-test/switch",
        async (req: Request, res: Response, next: NextFunction) => {
            if (!shouldUseLocalTestSession()) {
                res.status(404).send("Not found");
                return;
            }
            try {
                const testerProgramMode = /^(1|true|yes|on)$/i.test(
                    process.env.TESTER_PROGRAM_MODE?.trim() ?? "",
                );
                if (testerProgramMode) {
                    const { resolveTesterAgreement } = await import(
                        "@/services/TesterProgramService"
                    );
                    if (!(await resolveTesterAgreement(req))) {
                        res.status(401).json({
                            success: false,
                            error: "Accept the tester agreement before changing scenarios.",
                        });
                        return;
                    }
                }
                const profile = normalizeLocalTestProfileSelection(
                    req.query.profile,
                    req.query.departments,
                    req.query.rank,
                );
                if (!profile) {
                    res.status(400).json({
                        success: false,
                        error: "Unknown testing profile.",
                    });
                    return;
                }

                const session = resolveSessionFromRequest(req);
                if (session && isLocalTestSessionToken(session.accessToken)) {
                    deleteSession(session.id);
                    clearSessionCookieAllVariants(req, res);
                }
                res.cookie(
                    LOCAL_TEST_PROFILE_COOKIE,
                    serializeLocalTestProfile(profile),
                    localTestProfileCookieOptions(req),
                );
                syncLocalTestStaffOverride(profile);

                // Department/rank changes reuse the same synthetic user id;
                // flush the cached staff context so they apply immediately.
                const { invalidateSessionStaffContext } = await import(
                    "@/services/StaffService/sessionContext"
                );
                const staffUserId = localTestUserIdForProfile({
                    key: "staff",
                    departments: [],
                    rank: "base",
                });
                if (staffUserId) invalidateSessionStaffContext(staffUserId);
                const profileUserId = localTestUserIdForProfile(profile);
                if (profileUserId) {
                    invalidateSessionStaffContext(profileUserId);
                }

                res.redirect(
                    303,
                    sanitizeLocalTestNextTarget(req.query.next),
                );
            } catch (error) {
                next(error);
            }
        },
    );
};

export const installAuthSessionMiddleware = (app: Express) => {
    app.set("trust proxy", true);
    app.use(restoreAuthenticationSession);
    app.use(enforceAuthenticatedMutationProtection);
    if (shouldUseLocalTestSession()) {
        installLocalTestProfileRoutes(app);
    }
};
