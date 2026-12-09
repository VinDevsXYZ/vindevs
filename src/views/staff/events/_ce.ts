// The prelude every Community Events page shares, as a view-layer helper.
//
// All fifteen CE pages open the same way: check the CE tier, load the rail's
// badge counts, then render inside renderCeWorkspace. Phase 2 of
// docs/frontend-rebuild-plan.md moves the first two steps here so the loaders
// are short and the tier rule has exactly one implementation
// (evaluateCeAccess, which requireCePage and requireCeApi also call).

import { hasAnyDepartment } from "@/services/StaffService/permissions";
import {
    evaluateCeAccess,
    loadCeShellCounts,
    type CeAccess,
    type CeShellCounts,
    type CeTier,
    type CeGuardContext,
} from "@/services/CommunityEventsService";
import type { ViewContext, ViewResult, ViewShell } from "../../_types";

export type CeCrumb = { label: string; href?: string };

/**
 * The CE workspace chrome, as data. It is a second shell — Phase 6 collapses it
 * into the one app shell — so it travels in the view model's `data` rather than
 * pretending to be part of ViewShell.
 */
export type CeChrome = {
    access: CeAccess;
    counts: CeShellCounts;
    activePath: string;
    crumbs: CeCrumb[];
    /** Needed to mint CSRF tokens for the CE forms. */
    sessionId: string;
};

export type CeViewOutcome =
    | { ok: true; chrome: CeChrome; context: CeGuardContext }
    | { ok: false; result: ViewResult<never> };

/**
 * Resolves CE access and the rail counts, or returns the refusal as a
 * ViewResult. An anonymous visitor gets a redirect to login with a return path;
 * an under-tiered one gets a 403 whose message names the tier required, so the
 * surface can render that without re-deriving it.
 */
export const resolveCeView = async (
    ctx: ViewContext,
    options: {
        minimumTier?: CeTier;
        activePath: string;
        crumbs: CeCrumb[];
    },
): Promise<CeViewOutcome> => {
    const verdict = await evaluateCeAccess(
        ctx.session,
        ctx.originalUrl || "/staff/events",
        { minimumTier: options.minimumTier },
    );
    if (!verdict.ok) {
        if (verdict.reason === "anonymous") {
            return {
                ok: false,
                result: {
                    kind: "redirect",
                    location: verdict.loginUrl,
                },
            };
        }
        return {
            ok: false,
            result: {
                kind: "error",
                status: 403,
                code: verdict.requiredTier
                    ? "ce_tier_required"
                    : "ce_not_enrolled",
                message: verdict.message,
                shell: {
                    title: "Community Events access required",
                    description:
                        "This area is restricted to the VinDevs CE team.",
                    navActive: "/staff/events",
                    sessionUser: verdict.context.sessionUser,
                    // The refused page still renders the staff nav when the
                    // visitor is staff somewhere else, which is why this
                    // travels with the refusal rather than being re-derived.
                    showStaffNav: hasAnyDepartment(
                        verdict.context.access.snapshot,
                    ),
                },
            },
        };
    }

    const counts = await loadCeShellCounts();
    return {
        ok: true,
        context: verdict.context,
        chrome: {
            access: verdict.context.access,
            counts,
            activePath: options.activePath,
            crumbs: options.crumbs,
            sessionId: verdict.context.session.id,
        },
    };
};

/** The shell metadata a CE page needs; the CE chrome itself is in `data`. */
export const ceShell = (
    ctx: ViewContext,
    context: CeGuardContext,
    title: string,
    description?: string,
): ViewShell => ({
    title,
    description,
    navActive: "/staff/events",
    sessionUser: context.sessionUser,
    showStaffNav: ctx.showStaffNav,
});
