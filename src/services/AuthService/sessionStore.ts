import type { Request } from "express";
import crypto from "crypto";
import Configuration from "@/Configuration";
import type { StaffAccessSnapshot } from "@/services/StaffService/permissions";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import { Prisma } from "@/utils/prisma";
import { decryptToken, encryptToken } from "./tokenCrypto";

type DiscordUserProfile = {
    id: string;
    username: string;
    avatar: string | null;
    discriminator: string | null;
    globalName: string | null;
};

type DiscordGuildProfile = {
    id: string;
    name: string;
    icon: string | null;
    owner: boolean;
    permissions?: string;
};

type PersistedWebSessionState = Awaited<
    ReturnType<typeof Prisma.webSessionState.findUnique>
>;

/** Lightweight org-membership snapshot cached on the session (VinAuth). */
export type OrgMembershipSnapshot = {
    id: string; // organization id
    slug: string;
    name: string;
    role: string;
    permissions: string[];
};

export type SessionAuthProvider = "discord" | "google" | "github" | "vinauth";

export type WebSession = {
    id: string;
    user: DiscordUserProfile;
    guilds: DiscordGuildProfile[];
    staffGuilds: Array<{ id: string; name: string }>;
    accessToken: string;
    refreshToken: string;
    accessTokenExpires: number;
    authProvider: SessionAuthProvider;
    sessionExpiresAt: number;
    createdAt: number;
    staffAccess?: StaffAccessSnapshot | null;
    staffContextUpdatedAt?: number;
    staffContextPending?: boolean;
    lastStaffRoute?: string;
    lastStaffRouteUpdatedAt?: number;
    // "Acting as organization" context (VinAuth). null/undefined = personal.
    activeOrgId?: string | null;
    orgMemberships?: OrgMembershipSnapshot[];
};

const SESSION_COOKIE = "vindevs_session";
export const SESSION_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_RENEWAL_WINDOW_MS = 15 * 24 * 60 * 60 * 1000;
const PERSISTENCE_ERROR_THROTTLE_MS = 30_000;
const MAX_STAFF_ROUTE_LENGTH = 512;
const MAX_REDIRECT_ROUTE_LENGTH = 1024;

const stateStore = new Map<
    string,
    {
        expiresAt: number;
        redirectTo?: string;
        sessionId?: string;
    }
>();
const sessionStore = new Map<string, WebSession>();
const persistenceErrorThrottle = new Map<string, number>();
const sessionRestoreJobs = new Map<string, Promise<WebSession | null>>();

let hydrationPromise: Promise<void> | null = null;
let persistenceQueue: Promise<void> = Promise.resolve();

const sanitizeGuildList = <T extends { id: string }>(
    guilds: T[] | null | undefined,
) =>
    (Array.isArray(guilds) ? guilds : []).filter(
        (guild) => !isHiddenGuildId(guild.id),
    );

const sanitizeStaffAccess = (
    staffAccess: StaffAccessSnapshot | null | undefined,
) => {
    if (!staffAccess) return null;
    return {
        ...staffAccess,
        departments: (staffAccess.departments ?? []).filter(
            (entry) => !isHiddenGuildId(entry.guildId ?? null),
        ),
    };
};

const sanitizeStaffRoute = (route: string | null | undefined) => {
    if (typeof route !== "string") return undefined;
    const trimmed = route.trim();
    if (!trimmed || trimmed.length > MAX_STAFF_ROUTE_LENGTH) return undefined;
    if (!trimmed.startsWith("/staff") || trimmed.startsWith("//"))
        return undefined;

    try {
        const url = new URL(trimmed, "https://vindevs.local");
        if (url.origin !== "https://vindevs.local") {
            return undefined;
        }
        if (!url.pathname.startsWith("/staff")) {
            return undefined;
        }
        return `${url.pathname}${url.search}${url.hash}`;
    } catch (error) {
        return undefined;
    }
};

const sanitizeRelativeRoute = (route: string | null | undefined) => {
    if (typeof route !== "string") return undefined;
    const trimmed = route.trim();
    if (!trimmed || trimmed.length > MAX_REDIRECT_ROUTE_LENGTH) {
        return undefined;
    }
    if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
        return undefined;
    }

    try {
        const url = new URL(trimmed, "https://vindevs.local");
        if (url.origin !== "https://vindevs.local") {
            return undefined;
        }
        return `${url.pathname}${url.search}${url.hash}`;
    } catch (error) {
        return undefined;
    }
};

const signValue = (value: string) =>
    crypto
        .createHmac("sha256", Configuration.webApp.sessionSecret)
        .update(value)
        .digest("base64url");

const signaturesMatch = (value: string, signature: string) => {
    const expected = signValue(value);
    return (
        expected.length === signature.length &&
        crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
    );
};

const encodeSessionCookieValue = (sessionId: string) =>
    `${sessionId}.${signValue(sessionId)}`;

const decodeSessionCookieValue = (value: string | null | undefined) => {
    if (!value) return null;
    const separator = value.lastIndexOf(".");
    if (separator < 0) {
        return /^[a-f0-9]{48}$/i.test(value) ? value : null;
    }
    const sessionId = value.slice(0, separator);
    const signature = value.slice(separator + 1);
    return /^[a-f0-9]{48}$/i.test(sessionId) &&
        signaturesMatch(sessionId, signature)
        ? sessionId
        : null;
};

// The browser can hold several cookies with the session cookie's name at
// once (host-only vs parent-domain variants from before the cookie-domain
// change). cookie.parse() keeps only the FIRST occurrence and browsers send
// the oldest cookie first, so a stale variant would permanently shadow the
// live one, the "infinite logout" loop. Read every occurrence instead and
// let callers try each candidate.
const readSessionCookieRawValues = (req: Request) => {
    if (!req.headers.cookie) return [];
    const values: string[] = [];
    for (const part of req.headers.cookie.split(";")) {
        const separator = part.indexOf("=");
        if (separator < 0) continue;
        if (part.slice(0, separator).trim() !== SESSION_COOKIE) continue;
        const value = part.slice(separator + 1).trim();
        if (value) values.push(value);
    }
    return values;
};

const readSessionIdCandidatesFromRequest = (req: Request) => {
    const ids: string[] = [];
    for (const raw of readSessionCookieRawValues(req)) {
        const sessionId = decodeSessionCookieValue(raw);
        if (sessionId && !ids.includes(sessionId)) ids.push(sessionId);
    }
    return ids;
};

export const countSessionCookiesInRequest = (req: Request) =>
    readSessionCookieRawValues(req).length;

const parseJson = <T>(value: string | null | undefined, fallback: T): T => {
    if (typeof value !== "string" || !value.trim()) {
        return fallback;
    }
    try {
        return JSON.parse(value) as T;
    } catch (error) {
        return fallback;
    }
};

const toTimestamp = (value: Date | number | null | undefined) => {
    if (value instanceof Date) return value.getTime();
    if (typeof value === "number" && Number.isFinite(value)) return value;
    return undefined;
};

const toDate = (value: number | null | undefined) =>
    typeof value === "number" && Number.isFinite(value)
        ? new Date(value)
        : null;

const logSessionPersistenceError = (context: string, error: unknown) => {
    const message =
        error instanceof Error
            ? error.message
            : typeof error === "string"
              ? error
              : "Unknown error";
    const key = `${context}:${message}`;
    const lastLoggedAt = persistenceErrorThrottle.get(key) ?? 0;
    const now = Date.now();
    if (now - lastLoggedAt < PERSISTENCE_ERROR_THROTTLE_MS) {
        return;
    }
    persistenceErrorThrottle.set(key, now);
    console.error(`${context}:`, error);
};

const normalizeAuthProvider = (value: unknown): SessionAuthProvider =>
    value === "google" || value === "github" || value === "vinauth"
        ? value
        : "discord";

const serializeSession = (session: WebSession) => ({
    id: session.id,
    userId: session.user.id,
    userJson: JSON.stringify(session.user),
    guildsJson: JSON.stringify(sanitizeGuildList(session.guilds)),
    staffGuildsJson: JSON.stringify(sanitizeGuildList(session.staffGuilds)),
    staffAccessJson: session.staffAccess
        ? JSON.stringify(sanitizeStaffAccess(session.staffAccess))
        : null,
    accessToken: encryptToken(session.accessToken),
    refreshToken: encryptToken(session.refreshToken),
    accessTokenExpires: new Date(session.accessTokenExpires),
    sessionExpiresAt: new Date(session.sessionExpiresAt),
    authProvider: session.authProvider,
    createdAt: new Date(session.createdAt),
    staffContextUpdatedAt: toDate(session.staffContextUpdatedAt),
    staffContextPending: session.staffContextPending === true,
    lastStaffRoute: sanitizeStaffRoute(session.lastStaffRoute) ?? null,
    lastStaffRouteUpdatedAt: toDate(session.lastStaffRouteUpdatedAt),
    activeOrgId: session.activeOrgId ?? null,
    orgMembershipsJson: session.orgMemberships
        ? JSON.stringify(session.orgMemberships)
        : null,
});

const deserializeSession = (
    record: PersistedWebSessionState | null | undefined,
): WebSession | null => {
    if (!record) return null;

    const user = parseJson<DiscordUserProfile | null>(record.userJson, null);
    if (!user?.id) {
        return null;
    }

    const staffAccess = sanitizeStaffAccess(
        parseJson<StaffAccessSnapshot | null>(record.staffAccessJson, null),
    );
    const sessionExpiresAt =
        toTimestamp(record.sessionExpiresAt) ??
        toTimestamp(record.accessTokenExpires);
    if (!sessionExpiresAt) {
        return null;
    }

    return {
        id: record.id,
        user,
        guilds: sanitizeGuildList(
            parseJson<DiscordGuildProfile[]>(record.guildsJson, []),
        ),
        staffGuilds: sanitizeGuildList(
            parseJson<Array<{ id: string; name: string }>>(
                record.staffGuildsJson,
                [],
            ),
        ),
        accessToken: decryptToken(record.accessToken),
        refreshToken: decryptToken(record.refreshToken),
        accessTokenExpires: toTimestamp(record.accessTokenExpires) ?? 0,
        authProvider: normalizeAuthProvider((record as any).authProvider),
        sessionExpiresAt,
        createdAt: toTimestamp(record.createdAt) ?? Date.now(),
        staffAccess: staffAccess ?? undefined,
        staffContextUpdatedAt: toTimestamp(record.staffContextUpdatedAt),
        staffContextPending: record.staffContextPending === true,
        lastStaffRoute: sanitizeStaffRoute(record.lastStaffRoute),
        lastStaffRouteUpdatedAt: toTimestamp(record.lastStaffRouteUpdatedAt),
        activeOrgId: (record as any).activeOrgId ?? null,
        orgMemberships: parseJson<OrgMembershipSnapshot[] | undefined>(
            (record as any).orgMembershipsJson,
            undefined,
        ),
    };
};

const queuePersistence = (
    task: () => Promise<void>,
    options?: { critical?: boolean },
) => {
    const run = persistenceQueue.catch(() => undefined).then(task);
    persistenceQueue = run.catch((error) => {
        logSessionPersistenceError("Failed to persist web session", error);
    });
    return options?.critical ? run : persistenceQueue;
};

const persistSession = (
    session: WebSession,
    options?: { critical?: boolean },
) =>
    queuePersistence(async () => {
        const payload = serializeSession(session);
        await (Prisma.webSessionState as any).upsert({
            where: { id: session.id },
            create: payload,
            update: {
                userId: payload.userId,
                userJson: payload.userJson,
                guildsJson: payload.guildsJson,
                staffGuildsJson: payload.staffGuildsJson,
                staffAccessJson: payload.staffAccessJson,
                accessToken: payload.accessToken,
                refreshToken: payload.refreshToken,
                accessTokenExpires: payload.accessTokenExpires,
                sessionExpiresAt: payload.sessionExpiresAt,
                authProvider: payload.authProvider,
                staffContextUpdatedAt: payload.staffContextUpdatedAt,
                staffContextPending: payload.staffContextPending,
                lastStaffRoute: payload.lastStaffRoute,
                lastStaffRouteUpdatedAt: payload.lastStaffRouteUpdatedAt,
                activeOrgId: payload.activeOrgId,
                orgMembershipsJson: payload.orgMembershipsJson,
            },
        });
    }, options);

const deletePersistedSession = (
    sessionId: string,
    options?: { critical?: boolean },
) =>
    queuePersistence(async () => {
        await Prisma.webSessionState.deleteMany({
            where: { id: sessionId },
        });
    }, options);

const pruneExpiredSessions = async () => {
    const now = Date.now();

    for (const [sessionId, session] of sessionStore.entries()) {
        if (session.sessionExpiresAt <= now) {
            sessionStore.delete(sessionId);
        }
    }

    await Prisma.webSessionState.deleteMany({
        where: {
            sessionExpiresAt: {
                lte: new Date(now),
            },
        },
    });
};

export const initializeSessionStore = async () => {
    if (hydrationPromise) {
        return hydrationPromise;
    }

    hydrationPromise = (async () => {
        await pruneExpiredSessions();

        const records = await Prisma.webSessionState.findMany({
            where: {
                sessionExpiresAt: {
                    gt: new Date(),
                },
            },
        });

        for (const record of records) {
            const session = deserializeSession(record);
            if (!session) continue;
            sessionStore.set(session.id, session);
        }
    })().catch((error) => {
        logSessionPersistenceError(
            "Failed to hydrate persisted web sessions",
            error,
        );
    });

    return hydrationPromise;
};

export const createState = (
    redirectTo?: string | null,
    sessionId?: string | null,
) => {
    const payload = Buffer.from(
        JSON.stringify({
            nonce: crypto.randomBytes(16).toString("hex"),
            expiresAt: Date.now() + 10 * 60 * 1000,
            redirectTo: sanitizeRelativeRoute(redirectTo),
            sessionId: sessionId || undefined,
        }),
    ).toString("base64url");
    const state = `${payload}.${signValue(payload)}`;
    stateStore.set(state, {
        expiresAt: Date.now() + 10 * 60 * 1000,
        redirectTo: sanitizeRelativeRoute(redirectTo),
        sessionId: sessionId || undefined,
    });
    return state;
};

export const verifyState = (state: string | undefined | null) => {
    if (!state) return false;
    const entry = stateStore.get(state);
    if (!entry || entry.expiresAt < Date.now()) {
        stateStore.delete(state);
        return false;
    }
    stateStore.delete(state);
    return true;
};

export const consumeState = (state: string | undefined | null) => {
    if (!state) return null;
    const entry = stateStore.get(state);
    stateStore.delete(state);
    if (entry && entry.expiresAt >= Date.now()) {
        return {
            redirectTo: entry.redirectTo,
            sessionId: entry.sessionId,
        };
    }

    const separator = state.lastIndexOf(".");
    if (separator < 0) return null;
    const payload = state.slice(0, separator);
    const signature = state.slice(separator + 1);
    if (!signaturesMatch(payload, signature)) return null;

    try {
        const decoded = JSON.parse(
            Buffer.from(payload, "base64url").toString("utf8"),
        ) as { expiresAt?: unknown; redirectTo?: unknown; sessionId?: unknown };
        if (
            typeof decoded.expiresAt !== "number" ||
            decoded.expiresAt < Date.now()
        ) {
            return null;
        }
        return {
            redirectTo: sanitizeRelativeRoute(
                typeof decoded.redirectTo === "string"
                    ? decoded.redirectTo
                    : undefined,
            ),
            sessionId:
                typeof decoded.sessionId === "string"
                    ? decoded.sessionId
                    : undefined,
        };
    } catch {
        return null;
    }
};

export const createSession = async (
    session: Omit<WebSession, "id" | "createdAt" | "sessionExpiresAt">,
) => {
    const id = crypto.randomBytes(24).toString("hex");
    const sanitizedStaffAccess = sanitizeStaffAccess(
        session.staffAccess ?? null,
    );
    const storedSession: WebSession = {
        id,
        createdAt: Date.now(),
        sessionExpiresAt: Date.now() + SESSION_DURATION_MS,
        ...session,
        guilds: sanitizeGuildList(session.guilds),
        staffGuilds: sanitizeGuildList(session.staffGuilds),
        staffAccess: sanitizedStaffAccess ?? undefined,
        staffContextUpdatedAt: session.staffContextUpdatedAt,
        staffContextPending: session.staffContextPending === true,
        lastStaffRoute: sanitizeStaffRoute(session.lastStaffRoute),
        lastStaffRouteUpdatedAt: session.lastStaffRouteUpdatedAt,
    };

    sessionStore.set(id, storedSession);
    try {
        await persistSession(storedSession, { critical: true });
    } catch (error) {
        sessionStore.delete(id);
        throw error;
    }
    return storedSession;
};

export const getSession = (sessionId: string | null | undefined) => {
    if (!sessionId) return null;

    if (!sessionStore.has(sessionId)) {
        void initializeSessionStore();
    }

    const session = sessionStore.get(sessionId);
    if (!session) return null;

    if (session.sessionExpiresAt < Date.now()) {
        sessionStore.delete(sessionId);
        void deletePersistedSession(sessionId);
        return null;
    }

    session.guilds = sanitizeGuildList(session.guilds);
    session.staffGuilds = sanitizeGuildList(session.staffGuilds);
    const sanitizedStaffAccess = sanitizeStaffAccess(
        session.staffAccess ?? null,
    );
    if (sanitizedStaffAccess) {
        session.staffAccess = sanitizedStaffAccess;
    } else {
        delete session.staffAccess;
    }

    const sanitizedRoute = sanitizeStaffRoute(session.lastStaffRoute);
    if (sanitizedRoute) {
        session.lastStaffRoute = sanitizedRoute;
    } else {
        delete session.lastStaffRoute;
    }

    return session;
};

const restoreSessionById = (sessionId: string) => {
    const existingJob = sessionRestoreJobs.get(sessionId);
    if (existingJob) return existingJob;

    const job = (async () => {
        const record = await Prisma.webSessionState.findUnique({
            where: { id: sessionId },
        });
        const restored = deserializeSession(record);
        if (!restored || restored.sessionExpiresAt <= Date.now()) {
            if (record) {
                await Prisma.webSessionState.deleteMany({
                    where: { id: sessionId },
                });
            }
            return null;
        }
        sessionStore.set(restored.id, restored);
        return restored;
    })()
        .catch((error) => {
            logSessionPersistenceError("Failed to restore web session", error);
            return null;
        })
        .finally(() => sessionRestoreJobs.delete(sessionId));

    sessionRestoreJobs.set(sessionId, job);
    return job;
};

export const restoreSessionFromRequest = async (req: Request) => {
    const candidates = readSessionIdCandidatesFromRequest(req);
    if (!candidates.length) return null;

    for (const sessionId of candidates) {
        const cached = getSession(sessionId);
        if (cached) return cached;
    }

    for (const sessionId of candidates) {
        const restored = await restoreSessionById(sessionId);
        if (restored) return restored;
    }
    return null;
};

export const renewSession = (sessionId: string | null | undefined) => {
    const session = getSession(sessionId);
    if (!session) return null;
    if (session.sessionExpiresAt - Date.now() <= SESSION_RENEWAL_WINDOW_MS) {
        session.sessionExpiresAt = Date.now() + SESSION_DURATION_MS;
        void persistSession(session);
    }
    return session;
};

export const updateSessionTokens = (
    sessionId: string,
    tokens: Pick<
        WebSession,
        "accessToken" | "refreshToken" | "accessTokenExpires"
    >,
) => {
    const session = getSession(sessionId);
    if (!session) return null;
    Object.assign(session, tokens);
    void persistSession(session);
    return session;
};

export const deleteSession = (sessionId: string | null | undefined) => {
    if (!sessionId) return;
    sessionStore.delete(sessionId);
    void deletePersistedSession(sessionId);
};

export const deleteSessionAndWait = async (
    sessionId: string | null | undefined,
) => {
    if (!sessionId) return;
    sessionStore.delete(sessionId);
    await deletePersistedSession(sessionId, { critical: true });
};

/**
 * Revokes every session belonging to a user, both the in-memory copies and
 * the persisted rows. Used after a password reset so old sessions can't survive.
 */
export const invalidateSessionsForUser = async (
    userId: string | null | undefined,
) => {
    if (!userId) return;
    for (const [id, session] of sessionStore.entries()) {
        if (session.user.id === userId) {
            sessionStore.delete(id);
        }
    }
    try {
        await (Prisma.webSessionState as any).deleteMany({ where: { userId } });
    } catch (error) {
        logSessionPersistenceError("Failed to invalidate user sessions", error);
    }
};

export const updateSessionStaffContext = (
    sessionId: string | null | undefined,
    context: {
        staffGuilds?: Array<{ id: string; name: string }>;
        staffAccess?: StaffAccessSnapshot | null;
        staffContextPending?: boolean;
        staffContextUpdatedAt?: number | null;
    },
) => {
    if (!sessionId) return null;
    const session = getSession(sessionId);
    if (!session) return null;

    if ("staffGuilds" in context && context.staffGuilds) {
        session.staffGuilds = sanitizeGuildList(context.staffGuilds);
    }

    if ("staffAccess" in context) {
        const sanitizedStaffAccess = sanitizeStaffAccess(
            context.staffAccess ?? null,
        );
        if (sanitizedStaffAccess) {
            session.staffAccess = sanitizedStaffAccess;
        } else {
            delete session.staffAccess;
        }
    }

    if ("staffContextPending" in context) {
        session.staffContextPending = context.staffContextPending === true;
    }

    if ("staffContextUpdatedAt" in context) {
        if (typeof context.staffContextUpdatedAt === "number") {
            session.staffContextUpdatedAt = context.staffContextUpdatedAt;
        } else {
            delete session.staffContextUpdatedAt;
        }
    } else if (
        ("staffGuilds" in context || "staffAccess" in context) &&
        context.staffContextPending !== true
    ) {
        session.staffContextUpdatedAt = Date.now();
    }

    void persistSession(session);
    return session;
};

/** Sets (or clears, with null) the "acting as organization" context. */
export const updateSessionActiveOrg = (
    sessionId: string | null | undefined,
    orgId: string | null,
) => {
    if (!sessionId) return null;
    const session = getSession(sessionId);
    if (!session) return null;
    session.activeOrgId = orgId ?? null;
    void persistSession(session);
    return session;
};

/** Refreshes the cached org memberships snapshot on the session. */
export const updateSessionOrgContext = (
    sessionId: string | null | undefined,
    memberships: OrgMembershipSnapshot[],
) => {
    if (!sessionId) return null;
    const session = getSession(sessionId);
    if (!session) return null;
    session.orgMemberships = memberships;
    // If the active org is no longer a membership, drop it.
    if (
        session.activeOrgId &&
        !memberships.some((m) => m.id === session.activeOrgId)
    ) {
        session.activeOrgId = null;
    }
    void persistSession(session);
    return session;
};

export const updateSessionLastStaffRoute = (
    sessionId: string | null | undefined,
    route: string | null | undefined,
) => {
    if (!sessionId) return null;
    const session = getSession(sessionId);
    if (!session) return null;

    const sanitizedRoute = sanitizeStaffRoute(route);
    if (!sanitizedRoute) {
        return session;
    }

    session.lastStaffRoute = sanitizedRoute;
    session.lastStaffRouteUpdatedAt = Date.now();
    void persistSession(session);
    return session;
};

export const resolveSessionFromRequest = (req: Request) => {
    for (const sessionId of readSessionIdCandidatesFromRequest(req)) {
        const session = getSession(sessionId);
        if (session) return session;
    }
    return null;
};

export const getSessionCookieName = () => SESSION_COOKIE;
export const getSessionCookieValue = (sessionId: string) =>
    encodeSessionCookieValue(sessionId);

export const resolveStaffResumeRoute = (
    session: Pick<WebSession, "lastStaffRoute"> | null | undefined,
    fallback = "/staff",
) => sanitizeStaffRoute(session?.lastStaffRoute) ?? fallback;

export type SessionUserPayload = {
    id: string;
    username: string;
    discriminator: string | null;
    avatarUrl: string | null;
    staffGuilds: Array<{ id: string; name: string }>;
    staffAccess?: StaffAccessSnapshot | null;
    authProvider?: SessionAuthProvider;
    activeOrgId?: string | null;
    organizations?: Array<{
        id: string;
        slug: string;
        name: string;
        role: string;
    }>;
};

export const buildSessionUser = (
    session: WebSession | null | undefined,
): SessionUserPayload | undefined => {
    if (!session) {
        return undefined;
    }
    const avatarUrl = session.user.avatar
        ? `https://cdn.discordapp.com/avatars/${session.user.id}/${session.user.avatar}.png`
        : null;
    return {
        id: session.user.id,
        username: session.user.username,
        discriminator: session.user.discriminator,
        avatarUrl,
        staffGuilds: session.staffGuilds,
        staffAccess: session.staffAccess ?? null,
        authProvider: session.authProvider,
        activeOrgId: session.activeOrgId ?? null,
        organizations: (session.orgMemberships ?? []).map((m) => ({
            id: m.id,
            slug: m.slug,
            name: m.name,
            role: m.role,
        })),
    };
};
