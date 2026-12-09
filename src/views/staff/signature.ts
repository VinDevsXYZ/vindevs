// View model for /staff/signature — capture a management signature.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// There is nothing to read but the access check: the page is a canvas and the
// signature is saved through the API. The predicate is replicated verbatim
// (Moderation or Administration), and `staffAccess` is attached to the session
// user exactly as the page did, because the shell reads it for the staff nav.

import {
    hasAnyDepartmentOf,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import type { ViewLoader, ViewResult } from "../_types";

export type StaffSignatureData = {
    /** False renders this page's own 403, not the shared staff one. */
    hasSignatureAccess: boolean;
};

export const load: ViewLoader<StaffSignatureData> = async (
    ctx,
): Promise<ViewResult<StaffSignatureData>> => {
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: `/login/start?next=${encodeURIComponent(
                ctx.originalUrl || "/staff/signature",
            )}`,
        };
    }

    const access = await resolveStaffAccessSnapshot(ctx.session.user.id);
    const sessionUser = ctx.sessionUser && {
        ...ctx.sessionUser,
        staffAccess: access ?? ctx.sessionUser.staffAccess ?? null,
    };
    const hasSignatureAccess = hasAnyDepartmentOf(access, [
        "moderation",
        "administration",
    ]);

    return {
        kind: "view",
        status: hasSignatureAccess ? undefined : 403,
        envelope: {
            shell: {
                title: "Management signature",
                description:
                    "Capture your signature for coaching and counseling approvals.",
                navActive: "staff",
                sessionUser,
                showStaffNav: true,
            },
            data: { hasSignatureAccess },
        },
    };
};

export default load;
