// The staff access check, as a view-layer helper.
//
// Phase 2 of docs/frontend-rebuild-plan.md. Every staff page opens with
// requireStaffPage, which writes a redirect or a 403 page. The decision behind
// it is evaluateStaffAccess (src/utils/staffGuard.ts), which requireStaffPage
// and requireStaffApi also call, so the rule has one implementation and a
// loader can reach it without touching `res`.

import {
    evaluateStaffAccess,
    type StaffGuardContext,
    type StaffGuardOptions,
} from "@/utils/staffGuard";
import { hasAnyDepartment } from "@/services/StaffService/permissions";
import type { ViewContext, ViewResult, ViewShell } from "../_types";

export type StaffViewOutcome =
    | { ok: true; context: StaffGuardContext }
    | { ok: false; result: ViewResult<never> };

/**
 * Resolves staff access, or returns the refusal as a ViewResult: a redirect to
 * login for an anonymous visitor, a 403 whose message names what is missing for
 * an under-enrolled one. The message comes from the verdict so the two surfaces
 * cannot word the same refusal differently.
 */
export const resolveStaffView = async (
    ctx: ViewContext,
    options: StaffGuardOptions = {},
): Promise<StaffViewOutcome> => {
    const verdict = await evaluateStaffAccess(
        ctx.session,
        ctx.originalUrl || "/staff",
        options,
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
                status: 403,
                code: "staff_forbidden",
                message: verdict.message,
                shell: {
                    title: "Staff access required",
                    description:
                        "This area is restricted to VinDevs staff.",
                    navActive: "staff",
                    sessionUser: verdict.context.sessionUser,
                    // The refused page still shows the staff nav when the
                    // visitor is staff somewhere else.
                    showStaffNav: hasAnyDepartment(verdict.context.access),
                },
            },
        };
    }
    return { ok: true, context: verdict.context };
};

export const staffShell = (
    ctx: ViewContext,
    context: StaffGuardContext,
    title: string,
    options: { description?: string; navActive?: string } = {},
): ViewShell => ({
    title,
    description: options.description,
    // Staff pages set their own nav key; the hub's own value is "staff".
    navActive: options.navActive ?? "staff",
    sessionUser: context.sessionUser,
    showStaffNav: true,
    staffAccess: context.access,
});
