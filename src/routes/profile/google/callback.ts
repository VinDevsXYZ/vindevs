import type { Request, Response } from "express";
import {
    consumeState,
    getSessionCookieName,
    getSessionCookieValue,
    resolveSessionFromRequest,
} from "@/services/AuthService/sessionStore";
import {
    exchangeGoogleCode,
    fetchGoogleUserInfo,
} from "@/services/AuthService/google";
import { Prisma } from "@/utils/prisma";
import type { Prisma as PrismaTypes } from "@/../generated/prisma";
import {
    clearSessionCookieAllVariants,
    clearSessionCookieOptions,
    getOAuthStateCookieName,
    matchesOAuthStateCookie,
    sessionCookieOptions,
} from "@/middleware/authSession";
import {
    buildProviderUserId,
    findProviderIdentity,
    upsertProviderIdentity,
} from "@/services/AuthService/identities";
import { createProviderSession } from "@/services/AuthService/providerSession";
import {
    refreshSessionStaffContext,
    warmSessionStaffContext,
} from "@/services/StaffService/sessionContext";
import { logError, logWarn } from "@/utils/logger";

const normalizeConnectedAccounts = (value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return { ...(value as Record<string, unknown>) };
};
const isUsableOAuthString = (value: unknown): value is string =>
    typeof value === "string" && value.length > 0 && value.length <= 4096;

function resolveProfileReturnUrl(req: Request, target: string): string {
    if (!target.startsWith("/")) return target;
    const explicit = process.env.VINDEVS_WEB_ORIGIN?.trim();
    if (explicit) return `${explicit.replace(/\/$/, "")}${target}`;
    const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "");
    if (host === "127.0.0.1:3100") return `http://127.0.0.1:3000${target}`;
    if (host === "localhost:3100") return `http://localhost:3000${target}`;
    return target;
}

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    const { code, state, error } = req.query;
    if (error) {
        return res.redirect(
            session
                ? resolveProfileReturnUrl(
                      req,
                      `/profile?google=${encodeURIComponent(String(error))}`,
                  )
                : resolveProfileReturnUrl(
                      req,
                      `/login?google=${encodeURIComponent(String(error))}`,
                  ),
        );
    }

    const rawState = isUsableOAuthString(state) ? state : null;
    const stateCookieMatches = matchesOAuthStateCookie(req, rawState, "google");
    const statePayload =
        rawState && stateCookieMatches ? consumeState(rawState) : null;
    res.clearCookie(
        getOAuthStateCookieName("google"),
        clearSessionCookieOptions(req),
    );
    if (
        !isUsableOAuthString(code) ||
        !rawState ||
        !stateCookieMatches ||
        !statePayload ||
        (statePayload.sessionId && statePayload.sessionId !== session?.id)
    ) {
        logWarn("Rejected Google OAuth callback with invalid state", {
            hasCode: Boolean(code),
            hasState: Boolean(state),
            stateCookieMatches,
            sessionBound: Boolean(statePayload?.sessionId),
            hasSession: Boolean(session),
        });
        return res.redirect("/login?google=invalid_state");
    }

    try {
        const token = await exchangeGoogleCode(code);
        const googleUser = await fetchGoogleUserInfo(token.access_token);
        if (!googleUser.sub) {
            return res.redirect(
                resolveProfileReturnUrl(req, "/profile?google=missing_profile"),
            );
        }

        const existingIdentity = await findProviderIdentity(
            "google",
            googleUser.sub,
        );
        if (
            session &&
            existingIdentity &&
            existingIdentity.userId !== session.user.id
        ) {
            return res.redirect(
                resolveProfileReturnUrl(req, "/profile?google=already_linked"),
            );
        }
        const userId =
            session?.user.id ??
            existingIdentity?.userId ??
            buildProviderUserId("google", googleUser.sub);
        const profile = await Prisma.userProfile.upsert({
            where: { discordId: userId },
            create: { discordId: userId },
            update: {},
        });
        const accounts = normalizeConnectedAccounts(
            (profile as { connectedAccounts?: unknown }).connectedAccounts,
        );
        accounts.google = {
            url: googleUser.email
                ? `mailto:${googleUser.email}`
                : `https://myaccount.google.com/profile`,
            label: googleUser.email || googleUser.name || "Google account",
            linkedAt: new Date().toISOString(),
            googleSubject: googleUser.sub,
            name: googleUser.name ?? null,
            picture: googleUser.picture ?? null,
            emailVerified: googleUser.email_verified === true,
        };

        await Prisma.userProfile.update({
            where: { discordId: userId },
            data: { connectedAccounts: accounts as PrismaTypes.InputJsonValue },
        });
        const identity = await upsertProviderIdentity({
            provider: "google",
            providerAccountId: googleUser.sub,
            userId,
            email: googleUser.email ?? null,
            displayName:
                googleUser.name ?? googleUser.email ?? "Google account",
            avatarUrl: googleUser.picture ?? null,
            metadata: {
                emailVerified: googleUser.email_verified === true,
            },
        });

        if (!session) {
            const providerSession = await createProviderSession({
                identity,
                accessToken: token.access_token,
                refreshToken: token.refresh_token,
                expiresAt: Date.now() + token.expires_in * 1000,
            });
            clearSessionCookieAllVariants(req, res);
            res.cookie(
                getSessionCookieName(),
                getSessionCookieValue(providerSession.id),
                sessionCookieOptions(req),
            );
            void warmSessionStaffContext(providerSession);
            void refreshSessionStaffContext(providerSession);
        }

        return res.redirect(
            resolveProfileReturnUrl(
                req,
                statePayload.redirectTo || "/profile?google=linked",
            ),
        );
    } catch (error) {
        logError("Google OAuth callback failed", error);
        return res.redirect(
            session
                ? resolveProfileReturnUrl(req, "/profile?google=oauth_failed")
                : resolveProfileReturnUrl(req, "/login?google=oauth_failed"),
        );
    }
}
