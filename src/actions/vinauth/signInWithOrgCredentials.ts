// VinAuth sign-in: organization email + password.
//
// Ported from the POST half of src/routes/vinauth/login.ts in Phase 2 of
// docs/frontend-rebuild-plan.md. The page re-renders its form for every
// failure, so the failures are `rerender` results carrying the status the page
// used to send; the JSON surface answers the same statuses.
//
// The rate limiter moves with the action rather than staying on the route:
// there are two routes now (the form and the API) and a budget that each one
// counts separately is not a budget.

import { createVinAuthSession } from "@/services/AuthService/providerSession";
import { deleteSessionAndWait } from "@/services/AuthService/sessionStore";
import { createRouteRateLimiter } from "@/middleware/security";
import {
    buildOrgMembershipsSnapshot,
    verifyOrgCredentialLogin,
} from "@/services/OrganizationService";
import {
    done,
    rerender,
    type Action,
    type AnonymousActionContext,
} from "../_types";

const loginLimiter = createRouteRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 12,
});

/** Only same-site relative paths are honored as a post-login redirect target. */
export const safeVinAuthRedirect = (value: unknown): string => {
    if (typeof value !== "string") return "/organizations";
    if (!value.startsWith("/") || value.startsWith("//")) {
        return "/organizations";
    }
    return value.slice(0, 512);
};

export const signInWithOrgCredentials: Action<AnonymousActionContext> = async (
    ctx,
) => {
    // Unauthenticated POST: the session CSRF middleware does not cover this, so
    // enforce same-origin here.
    if (!ctx.csrf.sameOrigin) {
        return rerender(
            403,
            "Your session could not be verified. Please try again.",
        );
    }
    if (!loginLimiter.checkKey(ctx.clientIp).allowed) {
        return rerender(
            429,
            "Too many attempts. Please wait a moment and try again.",
        );
    }

    const email = typeof ctx.body.email === "string" ? ctx.body.email : "";
    const password =
        typeof ctx.body.password === "string" ? ctx.body.password : "";
    if (!email || !password) {
        return rerender(400, "Enter your email and password.", {
            values: { email },
        });
    }

    const result = await verifyOrgCredentialLogin(email, password);
    if (!result.ok) {
        return rerender(
            result.reason === "locked" ? 429 : 401,
            result.reason === "locked"
                ? "Too many attempts. Try again in a few minutes."
                : "Incorrect email or password.",
            { values: { email } },
        );
    }

    const previousSession = ctx.session;
    const memberships = await buildOrgMembershipsSnapshot(
        result.principalUserId,
    );
    const activeOrgId = result.orgId ?? memberships[0]?.id ?? null;
    const displayName =
        memberships.find((entry) => entry.id === activeOrgId)?.name ||
        memberships[0]?.name ||
        email.split("@")[0];

    const session = await createVinAuthSession({
        principalUserId: result.principalUserId,
        displayName,
        activeOrgId,
        orgMemberships: memberships,
        previousSession,
    });

    // The old session is dropped here rather than after the cookie is written,
    // which is the one ordering difference from the pre-port handler. Both
    // happen inside a single response; the cookie is issued by the surface
    // immediately after this returns.
    if (previousSession?.id && previousSession.id !== session.id) {
        await deleteSessionAndWait(previousSession.id);
    }

    const redirect = safeVinAuthRedirect(
        ctx.body.redirect ?? ctx.query.redirect,
    );
    return done(
        result.emailVerified ? redirect : "/organizations?verify=1",
        { emailVerified: result.emailVerified },
        [{ type: "issue-session", sessionId: session.id }],
    );
};
