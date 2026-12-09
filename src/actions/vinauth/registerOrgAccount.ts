// VinAuth registration: create an organization and sign its owner in.
//
// Ported from the POST half of src/routes/vinauth/register.ts in Phase 2 of
// docs/frontend-rebuild-plan.md. Success does not redirect: the page answers
// 201 with the verification link on it, because email transport is not wired
// yet and that link is the only way the owner can finish setup. So the action
// returns no redirect and hands the token back in `data`, and each surface
// decides what to do with it.

import { createVinAuthSession } from "@/services/AuthService/providerSession";
import { deleteSessionAndWait } from "@/services/AuthService/sessionStore";
import { createRouteRateLimiter } from "@/middleware/security";
import {
    buildOrgMembershipsSnapshot,
    EmailInUseError,
    registerOrgCredential,
} from "@/services/OrganizationService";
import { logError } from "@/utils/logger";
import {
    done,
    rerender,
    type Action,
    type AnonymousActionContext,
} from "../_types";

const registerLimiter = createRouteRateLimiter({
    windowMs: 60 * 60 * 1000,
    max: 8,
});

export type VinAuthRegisterValues = {
    orgName: string;
    kind: string;
    email: string;
    rep: string;
};

export const registerOrgAccount: Action<AnonymousActionContext> = async (
    ctx,
) => {
    if (!ctx.csrf.sameOrigin) {
        return rerender(
            403,
            "Your session could not be verified. Please try again.",
        );
    }
    if (!registerLimiter.checkKey(ctx.clientIp).allowed) {
        return rerender(
            429,
            "Too many attempts. Please wait a while and try again.",
        );
    }

    const values: VinAuthRegisterValues = {
        orgName: typeof ctx.body.orgName === "string" ? ctx.body.orgName : "",
        kind: typeof ctx.body.kind === "string" ? ctx.body.kind : "business",
        email: typeof ctx.body.email === "string" ? ctx.body.email : "",
        rep: typeof ctx.body.rep === "string" ? ctx.body.rep : "",
    };
    const password =
        typeof ctx.body.password === "string" ? ctx.body.password : "";

    let registered;
    try {
        registered = await registerOrgCredential({
            email: values.email,
            password,
            orgName: values.orgName,
            kind: values.kind,
            representativeName: values.rep || null,
        });
    } catch (error) {
        if (error instanceof EmailInUseError) {
            return rerender(
                409,
                "An account with that email already exists. Try signing in.",
                { values: { ...values } },
            );
        }
        const message =
            error instanceof Error
                ? error.message
                : "Could not create the organization.";
        // Validation errors are safe to surface; log anything unexpected.
        if (!(error instanceof Error)) {
            logError("VinAuth register failed", error);
        }
        return rerender(400, message, { values: { ...values } });
    }

    const previousSession = ctx.session;
    const memberships = await buildOrgMembershipsSnapshot(
        registered.principalUserId,
    );
    const session = await createVinAuthSession({
        principalUserId: registered.principalUserId,
        displayName: values.rep || values.orgName || "Organization",
        activeOrgId: registered.orgId,
        orgMemberships: memberships,
        previousSession,
    });
    if (previousSession?.id && previousSession.id !== session.id) {
        await deleteSessionAndWait(previousSession.id);
    }

    return done(
        undefined,
        {
            orgId: registered.orgId,
            orgName: values.orgName,
            // Presented once to the freshly-authenticated owner, which is what
            // would otherwise be emailed. Not a secret kept from them; it is
            // their own verification link.
            verifyUrl: `/vinauth/verify?token=${encodeURIComponent(
                registered.rawVerifyToken,
            )}`,
        },
        [{ type: "issue-session", sessionId: session.id }],
        201,
    );
};
