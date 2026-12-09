// The prelude every /organizations/:slug write shares, as a verdict.
//
// All nine of the org settings forms opened the same way: resolve the session,
// resolve the org by slug, check a permission, and map OrgPermissionError's
// reason onto a status. Nine copies of that is nine places for the mapping to
// drift, and the mapping is an access control. Phase 2 of
// docs/frontend-rebuild-plan.md keeps one copy.

import {
    FEATURE_UPGRADE_COPY,
    getOrgWithMembership,
    OrgPermissionError,
    OrgPlanError,
    requireOrgFeature,
    requireOrgPermission,
    type OrgFeature,
    type OrgPermission,
} from "@/services/OrganizationService";
import { reject, type ActionContext, type ActionResult } from "../_types";

/**
 * OrgPermissionError's reason as an HTTP status. "no-session" is 401 because
 * signing in could fix it, "not-found" is 404 because naming an org the caller
 * cannot see would leak its existence, and everything else is 403.
 */
export const orgPermissionStatus = (
    reason: OrgPermissionError["reason"],
): number =>
    reason === "no-session" ? 401 : reason === "not-found" ? 404 : 403;

/** Inferred from the service rather than from @prisma/client, whose generated
 *  model types are not re-exported under VinDB. */
type OrgLookup = NonNullable<Awaited<ReturnType<typeof getOrgWithMembership>>>;

export type ResolvedOrgTarget = {
    org: OrgLookup["org"];
    membership: OrgLookup["membership"] | null;
    /** The caller's effective permission set, when a permission was checked. */
    permissions: Set<OrgPermission>;
    isOwner: boolean;
};

export type OrgGuardOutcome =
    | { ok: true; target: ResolvedOrgTarget }
    | { ok: false; result: ActionResult };

/**
 * Resolves ctx.params.slug to an org the caller may act on.
 *
 * `permission` is checked when given. `feature` additionally requires the
 * org's plan to hold that feature, and a plan refusal answers 402 with the
 * billing page rather than a flat 403 — an upgrade is something the caller can
 * actually do, unlike a missing permission.
 */
export const resolveOrgForAction = async (
    ctx: ActionContext,
    options: { permission?: OrgPermission; feature?: OrgFeature } = {},
): Promise<OrgGuardOutcome> => {
    const slug = String(ctx.params.slug ?? "");
    const found = await getOrgWithMembership(slug, ctx.session.user.id);
    if (!found) return { ok: false, result: reject(404, "Not found.") };
    const org = found.org;

    let permissions = new Set<OrgPermission>();
    if (options.permission) {
        try {
            const guard = await requireOrgPermission(
                ctx.session,
                org.id,
                options.permission,
            );
            permissions = guard.permissions;
        } catch (error) {
            if (error instanceof OrgPermissionError) {
                return {
                    ok: false,
                    result: reject(
                        orgPermissionStatus(error.reason),
                        error.message,
                    ),
                };
            }
            throw error;
        }
    }

    if (options.feature) {
        try {
            await requireOrgFeature(org.id, options.feature);
        } catch (error) {
            if (error instanceof OrgPlanError) {
                // An archived org is read-only whatever its plan, so upgrade
                // copy would be a lie there.
                const upgradeRequired = error.reason === "upgrade-required";
                return {
                    ok: false,
                    result: reject(
                        upgradeRequired ? 402 : 403,
                        upgradeRequired
                            ? FEATURE_UPGRADE_COPY[options.feature]
                            : error.message,
                        upgradeRequired
                            ? {
                                  billingUrl: `/organizations/${org.slug}/billing`,
                              }
                            : undefined,
                    ),
                };
            }
            if (error instanceof OrgPermissionError) {
                return {
                    ok: false,
                    result: reject(
                        orgPermissionStatus(error.reason),
                        error.message,
                    ),
                };
            }
            throw error;
        }
    }

    return {
        ok: true,
        target: {
            org,
            membership: found.membership ?? null,
            permissions,
            isOwner: org.ownerUserId === ctx.session.user.id,
        },
    };
};
