// The prelude every /organizations/:slug page shares, as a view-layer helper.
//
// All fifteen org pages open with loadOrgContext: resolve the org by slug,
// check that the viewer is the owner or an active member, and resolve their
// permissions and the org's plan entitlements. Phase 2 of
// docs/frontend-rebuild-plan.md moves that behind evaluateOrgContext
// (src/utils/orgGuard.ts), which the page guard also calls, so the access rule
// has one implementation.
//
// Note the Set-to-array conversions. The view model is JSON (see
// src/views/_types.ts): a Set crosses as `{}`, so a page that asked
// `permissions.has("org.manage")` on the far side would get `false` for
// everyone and quietly hide every control. Arrays cross intact.

import type { OrgFeature, OrgPermission } from "@/services/OrganizationService";
import { evaluateOrgContext, type OrgContext } from "@/utils/orgGuard";
import type { ViewContext, ViewResult, ViewShell } from "../_types";

export type OrgChrome = {
    org: OrgContext["org"];
    membership: OrgContext["membership"];
    isOwner: boolean;
    /** The viewer's effective permissions, as an array. */
    permissions: OrgPermission[];
    /** The plan's features, lifted out of entitlements for the same reason. */
    features: OrgFeature[];
    entitlements: Omit<OrgContext["entitlements"], "features">;
    /** Archived orgs stay readable by their members; every page renders read-only. */
    isArchived: boolean;
    csrf: string;
};

export type OrgViewOutcome =
    | { ok: true; chrome: OrgChrome; context: OrgContext }
    | { ok: false; result: ViewResult<never> };

export const resolveOrgView = async (
    ctx: ViewContext,
): Promise<OrgViewOutcome> => {
    const verdict = await evaluateOrgContext(
        ctx.session,
        String(ctx.params.slug ?? ""),
    );
    if (!verdict.ok) {
        if (verdict.reason === "anonymous") {
            return {
                ok: false,
                result: { kind: "redirect", location: verdict.loginUrl },
            };
        }
        return {
            ok: false,
            result: {
                kind: "error",
                status: verdict.status,
                code:
                    verdict.reason === "not-found"
                        ? "org_not_found"
                        : "org_not_member",
                message: verdict.message,
                shell: {
                    title: verdict.title,
                    navActive: "/organizations",
                    sessionUser: ctx.sessionUser,
                },
            },
        };
    }

    const { features, ...entitlements } = verdict.context.entitlements;
    return {
        ok: true,
        context: verdict.context,
        chrome: {
            org: verdict.context.org,
            membership: verdict.context.membership,
            isOwner: verdict.context.isOwner,
            permissions: [...verdict.context.permissions],
            features: [...features],
            entitlements,
            isArchived: verdict.context.isArchived,
            csrf: verdict.context.csrf,
        },
    };
};

export const orgShell = (
    ctx: ViewContext,
    context: OrgContext,
    title: string,
    description?: string,
): ViewShell => ({
    title,
    description,
    navActive: "/organizations",
    sessionUser: context.sessionUser,
    showStaffNav: ctx.showStaffNav,
});
