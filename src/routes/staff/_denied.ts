// The page surface's answer to a staff view-loader refusal.
//
// The staff pages used to get this from requireStaffPage. Phase 2 of
// docs/frontend-rebuild-plan.md moves the decision into
// src/views/staff/_staff.ts so the Next.js app gets the same verdict, and this
// turns it back into the identical response.

import type { Request, Response } from "express";
import {
    resolveSessionFromRequest,
    type SessionUserPayload,
} from "@/services/AuthService/sessionStore";
import { hasAnyDepartment } from "@/services/StaffService/permissions";
import { renderPage } from "@/utils/render";
import {
    evaluateStaffAccess,
    type StaffGuardContext,
    type StaffGuardOptions,
} from "@/utils/staffGuard";
import type { ViewResult } from "@/views/_types";

export const renderStaffAccessDeniedPage = (input: {
    sessionUser: SessionUserPayload;
    showStaffNav: boolean;
    /** The refusal sentence, from the verdict. */
    message: string;
}) =>
    renderPage({
        title: "Staff access required",
        description: "This area is restricted to VinDevs staff.",
        navActive: "staff",
        sessionUser: input.sessionUser,
        showStaffNav: input.showStaffNav,
        body: `
                    <section style="max-width:560px;margin:48px auto;padding:28px;border:1px solid rgba(128,128,128,0.25);border-radius:16px;">
                        <h1 style="margin:0 0 12px;font-size:22px;">Staff access required</h1>
                        <p style="margin:0 0 18px;opacity:0.78;line-height:1.5;">${input.message}</p>
                        <a href="/staff" style="text-decoration:none;font-weight:600;">Back to staff hub</a>
                    </section>
                `,
    });

// Go-forward guard for staff PAGE routes: resolves session + a fresh staff
// access snapshot, redirects anonymous visitors to login, renders a 403 page
// for unauthorized users, and returns null in both cases. Callers only
// proceed when they receive a context back.
export const requireStaffPage = async (
    req: Request,
    res: Response,
    options: StaffGuardOptions = {},
): Promise<StaffGuardContext | null> => {
    const verdict = await evaluateStaffAccess(
        resolveSessionFromRequest(req),
        req.originalUrl ?? req.path ?? "/staff",
        options,
    );
    if (!verdict.ok && verdict.reason === "anonymous") {
        res.redirect(verdict.loginUrl);
        return null;
    }
    const context = verdict.context;

    if (!verdict.ok) {
        res.status(403).send(
            renderStaffAccessDeniedPage({
                sessionUser: context.sessionUser,
                showStaffNav: hasAnyDepartment(context.access),
                message: verdict.message,
            }),
        );
        return null;
    }

    return context;
};

/** Returns true when it has answered and the caller must stop. */
export const respondStaffNonView = (
    result: ViewResult<unknown>,
    res: Response,
): boolean => {
    if (result.kind === "redirect") {
        res.redirect(result.status ?? 302, result.location);
        return true;
    }
    if (result.kind === "error") {
        const sessionUser = result.shell?.sessionUser;
        if (!sessionUser) {
            res.status(result.status).send(result.message);
            return true;
        }
        res.status(result.status).send(
            renderStaffAccessDeniedPage({
                sessionUser,
                showStaffNav: Boolean(result.shell?.showStaffNav),
                message: result.message,
            }),
        );
        return true;
    }
    return false;
};

export type { Request as StaffPageRequest };
