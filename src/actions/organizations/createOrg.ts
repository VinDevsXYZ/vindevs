// Create an organization.
//
// Ported from the POST half of src/routes/organizations/new.ts in Phase 2 of
// docs/frontend-rebuild-plan.md.
//
// Everything created here lands on the free Workroom tier — createOrganization
// is the only place an Organization row is born and it never mints a paid one —
// and an owner may hold exactly one. The "you already hold one" refusal is a
// different page from a validation error, so it comes back as its own variant
// rather than as a generic message.

import {
    updateSessionActiveOrg,
    updateSessionOrgContext,
} from "@/services/AuthService/sessionStore";
import {
    buildOrgMembershipsSnapshot,
    createOrganization,
    OrgPlanError,
} from "@/services/OrganizationService";
import { recordOrgActivity } from "@/services/OrgActivityService";
import { done, rerender, type Action } from "../_types";

export const CREATE_ORG_WORKROOM_HELD = "workroom-held";

export const createOrg: Action = async (ctx) => {
    const orgName = typeof ctx.body.orgName === "string" ? ctx.body.orgName : "";
    const kind = typeof ctx.body.kind === "string" ? ctx.body.kind : "business";
    if (!orgName.trim()) {
        return rerender(400, "Give the organization a name.", {
            values: { orgName, kind },
        });
    }

    let organization;
    try {
        ({ organization } = await createOrganization({
            name: orgName,
            kind,
            ownerUserId: ctx.session.user.id,
        }));
    } catch (error) {
        if (
            error instanceof OrgPlanError &&
            error.reason === "upgrade-required"
        ) {
            return rerender(400, error.message, {
                variant: CREATE_ORG_WORKROOM_HELD,
                values: { orgName, kind },
            });
        }
        const message =
            error instanceof Error
                ? error.message
                : "Could not create the organization.";
        return rerender(400, message, { values: { orgName, kind } });
    }

    // Seed the activity heartbeat with the org's first event.
    void recordOrgActivity({
        orgId: organization.id,
        actorId: ctx.session.user.id,
        action: "org.created",
        category: "settings",
        targetLabel: organization.name,
    });

    // Refresh session org context and switch to the new org.
    const snapshot = await buildOrgMembershipsSnapshot(ctx.session.user.id);
    updateSessionOrgContext(ctx.session.id, snapshot);
    updateSessionActiveOrg(ctx.session.id, organization.id);
    return done(`/organizations/${organization.slug}`, {
        orgId: organization.id,
        slug: organization.slug,
    });
};
