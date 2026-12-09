import type { Request, Response } from "express";
import {
    buildSessionUser,
    resolveSessionFromRequest,
    type SessionUserPayload,
    type WebSession,
} from "@/services/AuthService/sessionStore";
import {
    hasAnyDepartment,
    hasAnyDepartmentOf,
    hasDepartmentRank,
    resolveStaffAccessSnapshot,
    type StaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    STAFF_RANK_ORDER,
    type StaffDepartmentKey,
    type StaffRankKey,
} from "@/services/StaffService/definitions";
import { canManageVinDevsStaff } from "@/services/GuildService";

export type StaffGuardOptions = {
    departments?: StaffDepartmentKey[];
    rank?: StaffRankKey;
    superuserOnly?: boolean;
    next?: string;
};

export type StaffGuardContext = {
    session: WebSession;
    sessionUser: SessionUserPayload;
    access: StaffAccessSnapshot;
};

const meetsMinimumRank = (
    access: StaffAccessSnapshot,
    departments: StaffDepartmentKey[] | undefined,
    rank: StaffRankKey
) => {
    if (access.isSuperuser) return true;
    if (departments?.length) {
        return departments.some((department) =>
            hasDepartmentRank(access, department, rank)
        );
    }
    const minimumIndex = STAFF_RANK_ORDER.indexOf(rank);
    if (minimumIndex === -1) return false;
    return access.departments.some((entry) => {
        if (!entry.rank) return false;
        const entryIndex = STAFF_RANK_ORDER.indexOf(entry.rank);
        return entryIndex !== -1 && entryIndex <= minimumIndex;
    });
};

const isAuthorized = (
    userId: string,
    access: StaffAccessSnapshot,
    options: StaffGuardOptions
) => {
    if (options.superuserOnly) {
        return access.isSuperuser || canManageVinDevsStaff(userId);
    }
    if (options.rank) {
        return meetsMinimumRank(access, options.departments, options.rank);
    }
    if (options.departments?.length) {
        return hasAnyDepartmentOf(access, options.departments);
    }
    return hasAnyDepartment(access);
};

const deniedMessage = (options: StaffGuardOptions) => {
    if (options.superuserOnly) {
        return "This area is limited to VinDevs superusers.";
    }
    if (options.departments?.length || options.rank) {
        return "Your staff enrollment does not include the department or rank required for this area.";
    }
    return "You are not enrolled as VinDevs staff.";
};

const resolveGuardContext = async (
    session: WebSession | null
): Promise<StaffGuardContext | null> => {
    if (!session) return null;
    const access = await resolveStaffAccessSnapshot(session.user.id);
    const sessionUser = buildSessionUser(session);
    if (!sessionUser) return null;
    sessionUser.staffAccess = access;
    return { session, sessionUser, access };
};

/**
 * The staff gate as a VERDICT rather than a written response.
 *
 * requireStaffPage and requireStaffApi both reduce to this; so does the view
 * layer, which cannot touch `res` (see src/views/_types.ts). Keeping one
 * predicate is the point: Phase 2 of the frontend rebuild moves the gates into
 * typed view models, and a gate that exists twice is a gate that will diverge.
 */
export type StaffAccessVerdict =
    | { ok: true; context: StaffGuardContext }
    | { ok: false; reason: "anonymous"; loginUrl: string }
    | {
          ok: false;
          reason: "forbidden";
          message: string;
          context: StaffGuardContext;
      };

export const evaluateStaffAccess = async (
    session: WebSession | null,
    /** Where to send an anonymous visitor back to after signing in. */
    returnTo: string,
    options: StaffGuardOptions = {}
): Promise<StaffAccessVerdict> => {
    const context = await resolveGuardContext(session);
    if (!context) {
        return {
            ok: false,
            reason: "anonymous",
            loginUrl: `/login/start?next=${encodeURIComponent(
                options.next ?? returnTo ?? "/staff"
            )}`,
        };
    }
    if (!isAuthorized(context.session.user.id, context.access, options)) {
        return {
            ok: false,
            reason: "forbidden",
            message: deniedMessage(options),
            context,
        };
    }
    return { ok: true, context };
};

// Go-forward guard for staff API routes: 401 JSON when anonymous, 403 JSON
// when the staff snapshot does not satisfy the requested capability.
export const requireStaffApi = async (
    req: Request,
    res: Response,
    options: StaffGuardOptions = {}
): Promise<StaffGuardContext | null> => {
    const verdict = await evaluateStaffAccess(
        resolveSessionFromRequest(req),
        req.originalUrl ?? req.path ?? "/staff",
        options
    );
    if (!verdict.ok && verdict.reason === "anonymous") {
        res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
        return null;
    }

    if (!verdict.ok) {
        res.status(403).json({
            success: false,
            error: verdict.message,
        });
        return null;
    }
    const context = verdict.context;

    return context;
};
