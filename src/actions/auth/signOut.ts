// Sign out: revoke the session and clear every cookie variant.
//
// Ported from the POST half of src/routes/login/logout.ts in Phase 2 of
// docs/frontend-rebuild-plan.md.
//
// The cookie clearing is an effect rather than something this function does,
// because only the surface holds the response — and it matters that BOTH
// surfaces clear every variant: a leftover host-only vindevs_session next to a
// Domain=vindevs.xyz one is the documented cause of the infinite-logout loop.

import {
    deleteSessionAndWait,
} from "@/services/AuthService/sessionStore";
import { logWarn } from "@/utils/logger";
import {
    done,
    reject,
    type Action,
    type AnonymousActionContext,
} from "../_types";

export const signOut: Action<AnonymousActionContext> = async (ctx) => {
    const session = ctx.session;
    if (session && !ctx.csrf.token) {
        logWarn("Blocked logout request with invalid CSRF", {
            userId: session.user.id,
        });
        return reject(403, "Invalid logout request.");
    }

    if (session) {
        await deleteSessionAndWait(session.id);
    }

    // Signing out with no session is not an error: it is the desired state.
    return done("/login", { signedOut: true }, [{ type: "clear-session" }]);
};
