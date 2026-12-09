// Switch (or clear, with an empty orgId) the "acting as organization" context.
//
// Ported from src/routes/organizations/switch.ts in Phase 2 of
// docs/frontend-rebuild-plan.md. That file was a POST-only endpoint living at a
// page path — an API route that had been filed in the wrong tree — so the move
// is to src/routes/api/orgs/switch.ts with the old path delegating, because the
// account menu's form in render.ts still posts to it.

import { updateSessionActiveOrg } from "@/services/AuthService/sessionStore";
import { safeInternalRedirect } from "@/services/AuthService/csrf";
import {
    getOrgWithMembership,
    isActiveMembership,
} from "@/services/OrganizationService";
import { done, reject, type Action } from "../_types";

export const switchActiveOrg: Action = async (ctx) => {
    const orgId = typeof ctx.body.orgId === "string" ? ctx.body.orgId : "";
    // An absent "redirect" field means the caller wants JSON, which is how the
    // JSON surface calls it; the account-menu form always sends one.
    const redirectTo = safeInternalRedirect(ctx.body.redirect, null);

    if (!orgId) {
        updateSessionActiveOrg(ctx.session.id, null);
        return done(redirectTo, { activeOrgId: null });
    }

    const found = await getOrgWithMembership(orgId, ctx.session.user.id);
    const isMember =
        found &&
        (found.org.ownerUserId === ctx.session.user.id ||
            isActiveMembership(found.membership));
    if (!found || !isMember) {
        return reject(403, "You are not a member of that organization.");
    }
    updateSessionActiveOrg(ctx.session.id, found.org.id);
    return done(redirectTo, { activeOrgId: orgId });
};
