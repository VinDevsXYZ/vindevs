// Accept or decline a pending organization invitation addressed to the current
// user (by Discord ID).
//
// Ported from src/routes/organizations/respond.ts — another POST-only endpoint
// at a page path. Phase 2 of docs/frontend-rebuild-plan.md.

import {
    updateSessionActiveOrg,
    updateSessionOrgContext,
} from "@/services/AuthService/sessionStore";
import { safeInternalRedirect } from "@/services/AuthService/csrf";
import {
    acceptPendingMembership,
    buildOrgMembershipsSnapshot,
    declinePendingMembership,
} from "@/services/OrganizationService";
import { done, reject, type Action } from "../_types";

export const respondToInvitation: Action = async (ctx) => {
    const orgId = typeof ctx.body.orgId === "string" ? ctx.body.orgId : "";
    const action = typeof ctx.body.action === "string" ? ctx.body.action : "";
    const redirectTo = safeInternalRedirect(ctx.body.redirect, "/organizations");

    if (!orgId) return reject(400, "Missing organization.");
    if (action !== "accept" && action !== "decline") {
        return reject(400, "Unknown action.");
    }

    try {
        if (action === "accept") {
            await acceptPendingMembership(orgId, ctx.session.user.id);
            // Refresh the session's org context so the org shows immediately.
            const snapshot = await buildOrgMembershipsSnapshot(
                ctx.session.user.id,
            );
            updateSessionOrgContext(ctx.session.id, snapshot);
            updateSessionActiveOrg(ctx.session.id, orgId);
        } else {
            await declinePendingMembership(orgId, ctx.session.user.id);
            const snapshot = await buildOrgMembershipsSnapshot(
                ctx.session.user.id,
            );
            updateSessionOrgContext(ctx.session.id, snapshot);
        }
    } catch (error) {
        // Kept as a 400 JSON body, which is what this endpoint did before the
        // port. It is a poor answer to a form POST — the invitee gets a page of
        // JSON — but Phase 2 is a move, not a redesign, and the parity harness
        // only proves what it can see.
        const message =
            error instanceof Error ? error.message : "Action failed.";
        return reject(400, message);
    }
    return done(redirectTo, { orgId, action });
};
