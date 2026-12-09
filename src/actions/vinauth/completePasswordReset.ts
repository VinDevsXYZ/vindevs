// VinAuth "choose a new password": complete a reset from a token.
//
// Ported from the POST half of src/routes/vinauth/reset/[token].ts in Phase 2
// of docs/frontend-rebuild-plan.md.

import {
    invalidateSessionsForUser,
} from "@/services/AuthService/sessionStore";
import { createRouteRateLimiter } from "@/middleware/security";
import { resetPassword } from "@/services/OrganizationService";
import {
    done,
    rerender,
    type Action,
    type AnonymousActionContext,
} from "../_types";

const resetLimiter = createRouteRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 8,
});

export const completePasswordReset: Action<AnonymousActionContext> = async (
    ctx,
) => {
    const token = String(ctx.params.token ?? "");
    if (!ctx.csrf.sameOrigin) {
        return rerender(
            403,
            "Your session could not be verified. Please try again.",
        );
    }
    if (!resetLimiter.checkKey(ctx.clientIp).allowed) {
        return rerender(429, "Too many attempts. Please wait a few minutes.");
    }

    const password =
        typeof ctx.body.password === "string" ? ctx.body.password : "";
    const confirm =
        typeof ctx.body.confirm === "string" ? ctx.body.confirm : "";
    if (password.length < 8) {
        return rerender(400, "Password must be at least 8 characters.");
    }
    if (password !== confirm) {
        return rerender(400, "Passwords do not match.");
    }

    let result: { ok: boolean; principalUserId?: string };
    try {
        result = await resetPassword(token, password);
    } catch (error) {
        const message =
            error instanceof Error
                ? error.message
                : "Could not reset the password.";
        return rerender(400, message);
    }
    if (!result.ok) {
        return rerender(400, "This reset link is invalid or has expired.");
    }
    // Revoke every existing session for the principal so a stolen session can't
    // outlive the reset.
    await invalidateSessionsForUser(result.principalUserId);
    return done("/vinauth/login?notice=reset");
};
