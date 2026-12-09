// View model for /vinauth/verify — confirm an organization email.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// This loader WRITES, and has to: the page IS the verification link, so loading
// it is what marks the address confirmed. There is no second step to move the
// write to. An absent or empty token is simply a failure, not an error — the
// page says the link did not work either way.

import { verifyEmail } from "@/services/OrganizationService";
import { queryString } from "../_context";
import type { ViewLoader, ViewResult } from "../_types";

export type VinAuthVerifyData = {
    /** True when the token was valid and the address is now confirmed. */
    ok: boolean;
    /** Whether a token was supplied at all, which reads differently. */
    hadToken: boolean;
};

export const load: ViewLoader<VinAuthVerifyData> = async (
    ctx,
): Promise<ViewResult<VinAuthVerifyData>> => {
    const token = queryString(ctx, "token") ?? "";
    const result = token ? await verifyEmail(token) : { ok: false };

    return {
        kind: "view",
        cacheControl: "no-store, private",
        envelope: {
            shell: {
                title: "Verify email",
                navActive: "/login",
                sessionUser: ctx.sessionUser,
            },
            data: { ok: Boolean(result.ok), hadToken: Boolean(token) },
        },
    };
};

export default load;
