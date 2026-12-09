import type { Request, Response } from "express";
import {
    consumeState,
    getSessionCookieName,
    getSessionCookieValue,
    resolveSessionFromRequest,
} from "@/services/AuthService/sessionStore";
import {
    exchangeGitHubCode,
    fetchGitHubPrimaryEmail,
    fetchGitHubUserInfo,
} from "@/services/AuthService/github";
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
                      `/profile?github=${encodeURIComponent(String(error))}`,
                  )
                : resolveProfileReturnUrl(
                      req,
                      `/login?github=${encodeURIComponent(String(error))}`,
                  ),
        );
    }

    const rawState = isUsableOAuthString(state) ? state : null;
    const stateCookieMatches = matchesOAuthStateCookie(req, rawState, "github");
    const statePayload =
        rawState && stateCookieMatches ? consumeState(rawState) : null;
    res.clearCookie(
        getOAuthStateCookieName("github"),
        clearSessionCookieOptions(req),
    );
    if (
        !isUsableOAuthString(code) ||
        !rawState ||
        !stateCookieMatches ||
        !statePayload ||
        (statePayload.sessionId && statePayload.sessionId !== session?.id)
    ) {
        logWarn("Rejected GitHub OAuth callback with invalid state", {
            hasCode: Boolean(code),
            hasState: Boolean(state),
            stateCookieMatches,
            sessionBound: Boolean(statePayload?.sessionId),
            hasSession: Boolean(session),
        });
        return res.redirect("/login?github=invalid_state");
    }

    try {
        const token = await exchangeGitHubCode(code);
        const githubUser = await fetchGitHubUserInfo(token.access_token ?? "");
        if (!githubUser.id || !githubUser.login) {
            return res.redirect(
                resolveProfileReturnUrl(req, "/profile?github=missing_profile"),
            );
        }

        const primaryEmail = await fetchGitHubPrimaryEmail(
            token.access_token ?? "",
        );
        const existingIdentity = await findProviderIdentity(
            "github",
            String(githubUser.id),
        );
        if (
            session &&
            existingIdentity &&
            existingIdentity.userId !== session.user.id
        ) {
            return res.redirect(
                resolveProfileReturnUrl(req, "/profile?github=already_linked"),
            );
        }
        const userId =
            session?.user.id ??
            existingIdentity?.userId ??
            buildProviderUserId("github", String(githubUser.id));
        const profile = await Prisma.userProfile.upsert({
            where: { discordId: userId },
            create: { discordId: userId },
            update: {},
        });
        const accounts = normalizeConnectedAccounts(
            (profile as { connectedAccounts?: unknown }).connectedAccounts,
        );
        accounts.github = {
            url:
                githubUser.html_url ?? `https://github.com/${githubUser.login}`,
            label: githubUser.name || `@${githubUser.login}`,
            linkedAt: new Date().toISOString(),
            githubId: String(githubUser.id),
            username: githubUser.login,
            avatarUrl: githubUser.avatar_url ?? null,
            email: primaryEmail?.email ?? githubUser.email ?? null,
            emailVerified: primaryEmail?.verified === true,
        };

        await Prisma.userProfile.update({
            where: { discordId: userId },
            data: { connectedAccounts: accounts as PrismaTypes.InputJsonValue },
        });
        const identity = await upsertProviderIdentity({
            provider: "github",
            providerAccountId: String(githubUser.id),
            userId,
            email: primaryEmail?.email ?? githubUser.email ?? null,
            displayName: githubUser.name || githubUser.login,
            avatarUrl: githubUser.avatar_url ?? null,
            metadata: {
                username: githubUser.login,
                profileUrl:
                    githubUser.html_url ??
                    `https://github.com/${githubUser.login}`,
                emailVerified: primaryEmail?.verified === true,
            },
        });

        if (!session) {
            const providerSession = await createProviderSession({
                identity,
                accessToken: token.access_token ?? "",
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
                statePayload.redirectTo || "/profile?github=linked",
            ),
        );
    } catch (error) {
        logError("GitHub OAuth callback failed", error);
        return res.redirect(
            session
                ? resolveProfileReturnUrl(req, "/profile?github=oauth_failed")
                : resolveProfileReturnUrl(req, "/login?github=oauth_failed"),
        );
    }
}
