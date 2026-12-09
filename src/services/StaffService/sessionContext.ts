import {
    type WebSession,
    updateSessionStaffContext,
} from "@/services/AuthService/sessionStore";
import { resolveStaffGuildsForUser } from "@/services/StaffService/access";
import {
    resolveStaffAccessSnapshot,
    type StaffAccessSnapshot,
} from "@/services/StaffService/permissions";

const STAFF_CONTEXT_TTL_MS = 10 * 60 * 1000;

type SessionStaffContext = {
    staffGuilds: Array<{ id: string; name: string }>;
    staffAccess: StaffAccessSnapshot | null;
    updatedAt: number;
};

const sessionStaffContextCache = new Map<
    string,
    { expiresAt: number; value: SessionStaffContext }
>();
const sessionStaffContextInflight = new Map<string, Promise<SessionStaffContext>>();

const hasFreshSessionContext = (
    session: WebSession | null | undefined,
    maxAgeMs = STAFF_CONTEXT_TTL_MS
) =>
    Boolean(
        session?.staffContextUpdatedAt &&
            Date.now() - session.staffContextUpdatedAt < maxAgeMs
    );

const readCachedContext = (userId: string) => {
    const cached = sessionStaffContextCache.get(userId);
    if (!cached) return null;
    if (cached.expiresAt <= Date.now()) {
        sessionStaffContextCache.delete(userId);
        return null;
    }
    return cached.value;
};

const writeCachedContext = (userId: string, value: SessionStaffContext) => {
    sessionStaffContextCache.set(userId, {
        expiresAt: Date.now() + STAFF_CONTEXT_TTL_MS,
        value,
    });
};

const applySessionContext = (
    session: WebSession,
    value: SessionStaffContext,
    pending = false
) => {
    updateSessionStaffContext(session.id, {
        staffGuilds: value.staffGuilds,
        staffAccess: value.staffAccess,
        staffContextPending: pending,
        staffContextUpdatedAt: pending ? session.staffContextUpdatedAt ?? null : value.updatedAt,
    });
    return {
        staffGuilds: value.staffGuilds,
        staffAccess: value.staffAccess,
        pending,
    };
};

const hasReusableSessionContext = (session: WebSession | null | undefined) =>
    Boolean(
        session &&
            (session.staffAccess ||
                session.staffGuilds?.length ||
                session.staffContextUpdatedAt)
    );

const readSessionContext = (
    session: WebSession,
    pending = false
) => ({
    staffGuilds: session.staffGuilds ?? [],
    staffAccess: session.staffAccess ?? null,
    pending,
});

const loadSessionContext = async (
    session: WebSession,
    options?: { markPending?: boolean }
) => {
    const cached = readCachedContext(session.user.id);
    if (cached) {
        return applySessionContext(session, cached, false);
    }
    const candidateGuildIds = session.guilds.map((guild) => guild.id);

    let pending = sessionStaffContextInflight.get(session.user.id);
    if (!pending) {
        pending = (async () => {
            const staffAccess = await resolveStaffAccessSnapshot(session.user.id, {
                candidateGuildIds,
            });
            const guilds = await resolveStaffGuildsForUser(
                session.user.id,
                staffAccess,
                candidateGuildIds
            );
            const value: SessionStaffContext = {
                staffGuilds: guilds.map((guild) => ({
                    id: guild.id,
                    name: guild.name,
                })),
                staffAccess,
                updatedAt: Date.now(),
            };
            writeCachedContext(session.user.id, value);
            return value;
        })()
            .then((value) => {
                applySessionContext(session, value, false);
                return value;
            })
            .finally(() => {
                sessionStaffContextInflight.delete(session.user.id);
            });

        sessionStaffContextInflight.set(session.user.id, pending);
    }

    if (options?.markPending !== false) {
        updateSessionStaffContext(session.id, {
            staffContextPending: true,
        });
    }

    const value = await pending;
    return {
        staffGuilds: value.staffGuilds,
        staffAccess: value.staffAccess,
        pending: false,
    };
};

export const resolveSessionStaffContext = async (
    session: WebSession,
    options?: { background?: boolean; maxAgeMs?: number }
) => {
    if (hasFreshSessionContext(session, options?.maxAgeMs)) {
        return {
            staffGuilds: session.staffGuilds,
            staffAccess: session.staffAccess ?? null,
            pending: session.staffContextPending === true,
        };
    }

    const cached = readCachedContext(session.user.id);
    if (cached) {
        return applySessionContext(session, cached, false);
    }

    if (hasReusableSessionContext(session)) {
        void loadSessionContext(session, { markPending: false }).catch((error) => {
            console.error("Failed to refresh session staff context:", error);
        });
        return readSessionContext(session, false);
    }

    if (options?.background) {
        void loadSessionContext(session, {
            markPending: !hasReusableSessionContext(session),
        }).catch((error) => {
            console.error("Failed to warm session staff context:", error);
            updateSessionStaffContext(session.id, {
                staffContextPending: false,
            });
        });
        return readSessionContext(
            session,
            !hasReusableSessionContext(session)
        );
    }

    return loadSessionContext(session);
};

export const warmSessionStaffContext = (session: WebSession) =>
    resolveSessionStaffContext(session, { background: true });

export const invalidateSessionStaffContext = (userId: string) => {
    sessionStaffContextCache.delete(userId);
    sessionStaffContextInflight.delete(userId);
};

export const refreshSessionStaffContext = async (session: WebSession) => {
    invalidateSessionStaffContext(session.user.id);
    updateSessionStaffContext(session.id, {
        staffContextUpdatedAt: null,
        staffContextPending: true,
    });
    return warmSessionStaffContext(session);
};
