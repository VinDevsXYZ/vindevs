// Accept an organization invite from a link token.
//
// Ported from the POST half of src/routes/join/org/[token].ts in Phase 2 of
// docs/frontend-rebuild-plan.md. Both failure modes rendered a page rather than
// a redirect, so they come back as `rerender`; the token travels in `values`
// because the CSRF failure page links back to the invite.

import {
    updateSessionActiveOrg,
    updateSessionOrgContext,
} from "@/services/AuthService/sessionStore";
import {
    acceptInvite,
    buildOrgMembershipsSnapshot,
} from "@/services/OrganizationService";
import { done, rerender, type Action } from "../_types";

export const acceptInviteToken: Action = async (ctx) => {
    const token = String(ctx.params.token ?? "");
    // Joining an organization changes who the account belongs to, so it gets
    // the same mutation guard every other org POST relies on.
    if (!ctx.csrf.token) {
        return rerender(
            403,
            "This invite request could not be verified. Open the invite link again and retry.",
            { values: { token }, variant: "unverified" },
        );
    }
    try {
        const { org } = await acceptInvite(token, ctx.session.user.id);
        const snapshot = await buildOrgMembershipsSnapshot(ctx.session.user.id);
        updateSessionOrgContext(ctx.session.id, snapshot);
        updateSessionActiveOrg(ctx.session.id, org.id);
        return done(`/organizations/${org.slug}`, {
            orgId: org.id,
            slug: org.slug,
        });
    } catch (error) {
        const message =
            error instanceof Error
                ? error.message
                : "Could not accept the invite.";
        return rerender(400, message, {
            values: { token },
            variant: "failed",
        });
    }
};
