import type { Request, Response } from "express";
import {
    exchangeDiscordCode,
    fetchDiscordGuilds,
    fetchDiscordUser,
} from "@/services/AuthService/discord";
import {
    consumeState,
    createSession,
    deleteSessionAndWait,
    getSessionCookieName,
    getSessionCookieValue,
    resolveSessionFromRequest,
} from "@/services/AuthService/sessionStore";
import {
    clearSessionCookieAllVariants,
    clearSessionCookieOptions,
    getOAuthStateCookieName,
    matchesOAuthStateCookie,
    sessionCookieOptions,
} from "@/middleware/authSession";
import Configuration from "@/Configuration";
import { Prisma } from "@/utils/prisma";
import { recordAuthEvent } from "@/community/telemetry";
import { CreateDetectionLog } from "@/services/ProfileService/Alts/Manager";
import {
    refreshSessionStaffContext,
    warmSessionStaffContext,
} from "@/services/StaffService/sessionContext";
import {
    moveProviderIdentitiesToUser,
    upsertProviderIdentity,
} from "@/services/AuthService/identities";
import { logError, logWarn } from "@/utils/logger";

const COOKIE_NAME = getSessionCookieName();
const isUsableOAuthString = (value: unknown): value is string =>
    typeof value === "string" && value.length > 0 && value.length <= 4096;

const normalizeConnectedAccounts = (value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
        ? { ...(value as Record<string, unknown>) }
        : {};

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const { code, state, error } = req.query;

    if (error) {
        return res.redirect(
            `/login?error=${encodeURIComponent(String(error))}`,
        );
    }

    const rawState = isUsableOAuthString(state) ? state : null;
    const stateCookieMatches = matchesOAuthStateCookie(req, rawState);
    const statePayload =
        rawState && stateCookieMatches ? consumeState(rawState) : null;
    res.clearCookie(getOAuthStateCookieName(), clearSessionCookieOptions(req));
    if (
        !isUsableOAuthString(code) ||
        !rawState ||
        !stateCookieMatches ||
        !statePayload
    ) {
        logWarn("Rejected Discord OAuth callback with invalid state", {
            hasCode: Boolean(code),
            hasState: Boolean(state),
            stateCookieMatches,
        });
        return res.redirect("/login?error=invalid_state");
    }

    try {
        const previousSession = resolveSessionFromRequest(req);
        const tokenResponse = await exchangeDiscordCode(code);
        const user = await fetchDiscordUser(tokenResponse.access_token);
        const guilds = await fetchDiscordGuilds(tokenResponse.access_token);
        const previousUserId = previousSession?.user.id;
        const shouldMergeProviderAccount =
            Boolean(previousUserId) &&
            previousUserId !== user.id &&
            previousSession?.authProvider !== "discord";
        const previousProfile = shouldMergeProviderAccount
            ? await Prisma.userProfile.findUnique({
                  where: { discordId: previousUserId! },
                  select: { connectedAccounts: true },
              })
            : null;
        const connectedAccounts = normalizeConnectedAccounts(
            previousProfile?.connectedAccounts,
        );
        connectedAccounts.discord = {
            url: `https://discord.com/users/${user.id}`,
            label: user.global_name || user.username,
            linkedAt: new Date().toISOString(),
            discordId: user.id,
            username: user.username,
        };
        // Read-before-upsert so signup and login are distinguishable events.
        // The profile row alone cannot answer "how many people registered this
        // week"; the SIGNUP event can.
        const existingProfile = await Prisma.userProfile.findUnique({
            where: { discordId: user.id },
            select: { discordId: true },
        });
        await Prisma.userProfile.upsert({
            where: { discordId: user.id },
            create: {
                discordId: user.id,
                connectedAccounts: connectedAccounts as any,
            },
            update: {
                connectedAccounts:
                    Object.keys(connectedAccounts).length > 1
                        ? (connectedAccounts as any)
                        : undefined,
            },
        });
        void recordAuthEvent({
            userId: user.id,
            isNewUser: !existingProfile,
            req,
            provider: "discord",
        }).catch(() => null);
        await upsertProviderIdentity({
            provider: "discord",
            providerAccountId: user.id,
            userId: user.id,
            displayName: user.global_name || user.username,
            avatarUrl: user.avatar
                ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png`
                : null,
            metadata: {
                username: user.username,
                discriminator: user.discriminator,
                avatar: user.avatar,
                globalName: user.global_name,
            },
        });
        if (shouldMergeProviderAccount && previousUserId) {
            await moveProviderIdentitiesToUser(previousUserId, user.id);
        }

        const session = await createSession({
            user: {
                id: user.id,
                username: user.username,
                avatar: user.avatar,
                discriminator: user.discriminator,
                globalName: user.global_name,
            },
            guilds: guilds.map((guild) => ({
                id: guild.id,
                name: guild.name,
                icon: guild.icon,
                owner: guild.owner,
                permissions: guild.permissions,
            })),
            staffGuilds: [],
            staffAccess: null,
            staffContextPending: true,
            accessToken: tokenResponse.access_token,
            refreshToken: tokenResponse.refresh_token,
            accessTokenExpires: Date.now() + tokenResponse.expires_in * 1000,
            authProvider: "discord",
            lastStaffRoute: previousSession?.lastStaffRoute,
            lastStaffRouteUpdatedAt: previousSession?.lastStaffRouteUpdatedAt,
        });

        // Kill stale host-only/domain cookie variants so the fresh cookie is
        // the only one the browser holds, a shadowing stale variant is what
        // caused the login → instant logout loop.
        clearSessionCookieAllVariants(req, res);
        res.cookie(
            COOKIE_NAME,
            getSessionCookieValue(session.id),
            sessionCookieOptions(req),
        );
        if (previousSession?.id && previousSession.id !== session.id) {
            await deleteSessionAndWait(previousSession.id);
        }

        // Trigger alt detection on login until handled.
        void CreateDetectionLog(
            user.id,
            Configuration.discordApp.servers.main ?? undefined,
        );
        void warmSessionStaffContext(session);
        void refreshSessionStaffContext(session);

        return res.redirect(statePayload.redirectTo || "/login?sync=1");
    } catch (err) {
        logError("Discord OAuth failed", err);
        return res.redirect("/login?error=oauth_failed");
    }
}
