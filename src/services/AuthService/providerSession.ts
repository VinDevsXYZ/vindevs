import {
    createSession,
    SESSION_DURATION_MS,
    type WebSession,
} from "./sessionStore";

type AuthIdentityRecord = {
    provider: string;
    userId: string;
    email: string | null;
    displayName: string | null;
    metadata: unknown;
};

const metadataObject = (value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};

const textValue = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : null;

export const createProviderSession = async ({
    identity,
    accessToken,
    refreshToken,
    expiresAt,
    previousSession,
}: {
    identity: AuthIdentityRecord;
    accessToken: string;
    refreshToken?: string | null;
    expiresAt?: number | null;
    previousSession?: WebSession | null;
}) => {
    const metadata = metadataObject(identity.metadata);
    const username =
        textValue(metadata.username) ||
        identity.displayName ||
        identity.email?.split("@")[0] ||
        `${identity.provider} user`;
    const globalName = identity.displayName || username;

    return createSession({
        user: {
            id: identity.userId,
            username,
            avatar: null,
            discriminator: null,
            globalName,
        },
        guilds: [],
        staffGuilds: [],
        staffAccess: null,
        staffContextPending: true,
        accessToken,
        refreshToken: refreshToken ?? "",
        accessTokenExpires: expiresAt ?? Date.now() + 60 * 60 * 1000,
        authProvider:
            identity.provider === "google" || identity.provider === "github"
                ? identity.provider
                : "discord",
        lastStaffRoute: previousSession?.lastStaffRoute,
        lastStaffRouteUpdatedAt: previousSession?.lastStaffRouteUpdatedAt,
    });
};

/**
 * Mints a fresh web session for a first-party VinAuth credential principal.
 * Unlike OAuth sessions this carries no Discord tokens and NEVER warms staff
 * context (staffContextPending:false), a credential principal is a business
 * actor, not a Discord member.
 */
export const createVinAuthSession = async ({
    principalUserId,
    displayName,
    activeOrgId,
    orgMemberships,
    previousSession,
}: {
    principalUserId: string;
    displayName: string;
    activeOrgId?: string | null;
    orgMemberships?: WebSession["orgMemberships"];
    previousSession?: WebSession | null;
}) =>
    createSession({
        user: {
            id: principalUserId,
            username: displayName,
            avatar: null,
            discriminator: null,
            globalName: displayName,
        },
        guilds: [],
        staffGuilds: [],
        staffAccess: null,
        staffContextPending: false,
        accessToken: "",
        refreshToken: "",
        accessTokenExpires: Date.now() + SESSION_DURATION_MS,
        authProvider: "vinauth",
        activeOrgId: activeOrgId ?? null,
        orgMemberships: orgMemberships ?? [],
        lastStaffRoute: previousSession?.lastStaffRoute,
        lastStaffRouteUpdatedAt: previousSession?.lastStaffRouteUpdatedAt,
    });
