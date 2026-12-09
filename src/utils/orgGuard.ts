// The organization access decision, outside the page layer.
//
// Symmetrical with src/utils/staffGuard.ts: the rule about who may act on an
// organization is needed by the HTML pages, by the action layer
// (src/actions/organizations/) and by the extracted view loaders
// (src/views/), and Phase 3 of docs/frontend-rebuild-plan.md deletes
// src/routes/. So the decision lives here and only the error PAGE stays with
// the routes.

import {
    buildSessionUser,
    updateSessionActiveOrg,
    updateSessionOrgContext,
    type WebSession,
} from "@/services/AuthService/sessionStore";
import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    getOrgWithMembership,
    isActiveMembership,
    resolveOrgPermissions,
    resolveOrgEntitlementsFrom,
    type OrgEntitlements,
    type OrgPermission,
} from "@/services/OrganizationService";
import { buildOrgMembershipsSnapshot } from "@/services/OrganizationService";

export type OrgContext = {
    session: WebSession;
    sessionUser: ReturnType<typeof buildSessionUser>;
    org: NonNullable<Awaited<ReturnType<typeof getOrgWithMembership>>>["org"];
    membership: NonNullable<
        Awaited<ReturnType<typeof getOrgWithMembership>>
    >["membership"];
    isOwner: boolean;
    permissions: Set<OrgPermission>;
    entitlements: OrgEntitlements;
    /** Archived orgs stay readable by their members; every page renders read-only. */
    isArchived: boolean;
    csrf: string;
};

/**
 * The access decision behind loadOrgContext, as a verdict.
 *
 * Phase 2 of docs/frontend-rebuild-plan.md needs this twice: the write path
 * (src/actions/organizations/) cannot touch `res`, and the extracted loaders
 * return their gate verdict as part of the view model. Keeping one copy of the
 * rule is the point — owners always pass, everyone else needs an ACTIVE
 * membership, and invited / declined / suspended rows are all non-membership.
 *
 * The session side effects stay here rather than in the renderer because they
 * are part of resolving the context: the account menu's org list is refreshed
 * when the org being opened has changed, and the acting-as org follows the org
 * being opened unless it is archived.
 */
export type OrgContextVerdict =
    | { ok: true; context: OrgContext }
    | { ok: false; reason: "anonymous"; loginUrl: string }
    | {
          ok: false;
          reason: "not-found" | "not-member";
          status: number;
          title: string;
          message: string;
      };

export const evaluateOrgContext = async (
    session: WebSession | null,
    slug: string,
): Promise<OrgContextVerdict> => {
    if (!session) {
        return {
            ok: false,
            reason: "anonymous",
            loginUrl: `/login?redirect=/organizations/${encodeURIComponent(
                slug,
            )}`,
        };
    }

    const found = await getOrgWithMembership(slug, session.user.id);
    if (!found) {
        return {
            ok: false,
            reason: "not-found",
            status: 404,
            title: "Organization not found",
            message: "This organization does not exist.",
        };
    }
    const { org, membership } = found;
    const isOwner = org.ownerUserId === session.user.id;
    if (!isOwner && !isActiveMembership(membership)) {
        return {
            ok: false,
            reason: "not-member",
            status: 403,
            title: "No access",
            message: "You are not a member of this organization.",
        };
    }

    const permissions = resolveOrgPermissions(membership, org, session.user.id);
    const entitlements = resolveOrgEntitlementsFrom(org);

    // The account menu owns the organization list. Refresh it when the
    // organization being viewed has changed since the snapshot was saved.
    const cachedMembership = session.orgMemberships?.find(
        (entry) => entry.id === org.id,
    );
    if (
        entitlements.isArchived
            ? cachedMembership
            : cachedMembership?.name !== org.name
    ) {
        const snapshot = await buildOrgMembershipsSnapshot(session.user.id);
        updateSessionOrgContext(session.id, snapshot);
    }
    if (!entitlements.isArchived && session.activeOrgId !== org.id) {
        updateSessionActiveOrg(session.id, org.id);
    }

    return {
        ok: true,
        context: {
            session,
            sessionUser: buildSessionUser(session),
            org,
            membership,
            isOwner,
            permissions,
            entitlements,
            isArchived: entitlements.isArchived,
            csrf: createCsrfToken(session.id),
        },
    };
};
