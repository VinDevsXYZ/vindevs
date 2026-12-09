// VinAuth "forgot password": request a reset link.
//
// Ported from the POST half of src/routes/vinauth/reset/index.ts in Phase 2 of
// docs/frontend-rebuild-plan.md.
//
// The response is deliberately identical whether or not an account exists, so
// this endpoint cannot be used to enumerate customers. It therefore has no
// failure result for "no such account" — that is the success path.

import { createRouteRateLimiter } from "@/middleware/security";
import { requestPasswordReset } from "@/services/OrganizationService";
import Configuration from "@/Configuration";
import { logInfo } from "@/utils/logger";
import {
    done,
    rerender,
    type Action,
    type AnonymousActionContext,
} from "../_types";

const resetLimiter = createRouteRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 6,
});

export const RESET_REQUESTED_NOTICE =
    "If an account exists for that email, a reset link has been sent.";

export const requestPasswordResetLink: Action<
    AnonymousActionContext
> = async (ctx) => {
    if (!ctx.csrf.sameOrigin) {
        return rerender(
            403,
            "Your session could not be verified. Please try again.",
        );
    }
    if (!resetLimiter.checkKey(ctx.clientIp).allowed) {
        return rerender(429, "Too many requests. Please wait a few minutes.");
    }

    const email = typeof ctx.body.email === "string" ? ctx.body.email : "";
    const { rawResetToken } = await requestPasswordReset(email);
    // NEVER surface the token to the requester (they may not own the email).
    // Until email transport is wired, log it server-side for operators/testing.
    if (rawResetToken) {
        const base = Configuration.webApp.baseUrl.replace(/\/$/, "");
        logInfo("VinAuth password reset requested", {
            resetUrl: `${base}/vinauth/reset/${rawResetToken}`,
        });
    }
    return done(undefined, { notice: RESET_REQUESTED_NOTICE });
};
