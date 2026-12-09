/**
 * CE access resolution.
 *
 * Turns the platform-wide staff snapshot into the three-tier model the CE
 * guidebook is written in, then answers capability questions from the matrix.
 * No CE surface should ever reach for a staff rank directly.
 */

import type { Request, Response } from "express";
import {
    hasAnyDepartment,
    resolveStaffAccessSnapshot,
    type StaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import type { StaffRankKey } from "@/services/StaffService/definitions";
import {
    buildSessionUser,
    resolveSessionFromRequest,
    type SessionUserPayload,
    type WebSession,
} from "@/services/AuthService/sessionStore";
import { renderPage } from "@/utils/render";
// /ux is served with an immutable cache header; without the version query this
// denial page pins ce-events.css forever for anyone who has loaded it once.
import { CE_ASSET_VERSION } from "@/routes/staff/events/_shell";
import {
    capabilityLevel,
    tierAtLeast,
    type CeCapability,
    type CeCapabilityLevel,
    type CeTier,
} from "./definitions";

/** Departments whose members work the CE surface. */
const CE_DEPARTMENTS = ["community_representatives", "administration"] as const;

const RANK_TO_TIER: Record<StaffRankKey, CeTier> = {
    department_leader: "management",
    team_leader: "management",
    management: "management",
    senior: "senior",
    base: "staff",
    trial: "staff",
};

export type CeAccess = {
    userId: string;
    /** False for anyone outside the CE departments. */
    isCeStaff: boolean;
    isSuperuser: boolean;
    tier: CeTier;
    /** The underlying staff rank that produced the tier, for display. */
    rank: StaffRankKey | null;
    rankLabel: string | null;
    departmentLabel: string | null;
    snapshot: StaffAccessSnapshot;
};

const highestCeTier = (snapshot: StaffAccessSnapshot) => {
    let best: { tier: CeTier; rank: StaffRankKey | null; entry: (typeof snapshot.departments)[number] } | null =
        null;

    for (const entry of snapshot.departments) {
        if (!CE_DEPARTMENTS.includes(entry.key as (typeof CE_DEPARTMENTS)[number])) {
            continue;
        }
        const tier = entry.rank ? RANK_TO_TIER[entry.rank] : "staff";
        if (!best || tierAtLeast(tier, best.tier)) {
            best = { tier, rank: entry.rank ?? null, entry };
        }
    }

    return best;
};

export const resolveCeAccessFromSnapshot = (
    snapshot: StaffAccessSnapshot,
): CeAccess => {
    const best = highestCeTier(snapshot);

    if (snapshot.isSuperuser) {
        return {
            userId: snapshot.userId,
            isCeStaff: true,
            isSuperuser: true,
            tier: "management",
            rank: best?.rank ?? null,
            rankLabel: best?.entry.rankLabel ?? "Superuser",
            departmentLabel: best?.entry.label ?? "Superuser",
            snapshot,
        };
    }

    return {
        userId: snapshot.userId,
        isCeStaff: Boolean(best),
        isSuperuser: false,
        tier: best?.tier ?? "staff",
        rank: best?.rank ?? null,
        rankLabel: best?.entry.rankLabel ?? null,
        departmentLabel: best?.entry.label ?? null,
        snapshot,
    };
};

export const resolveCeAccess = async (userId: string): Promise<CeAccess> =>
    resolveCeAccessFromSnapshot(await resolveStaffAccessSnapshot(userId));

// --------------------------------------------------------------------------
// Capability questions
// --------------------------------------------------------------------------

export const ceCapability = (
    access: CeAccess,
    capability: CeCapability,
): CeCapabilityLevel =>
    access.isCeStaff ? capabilityLevel(capability, access.tier) : "no";

/** True only when the tier performs the action directly, with no queue hop. */
export const ceCan = (access: CeAccess, capability: CeCapability) =>
    ceCapability(access, capability) === "yes";

/** True when the action is available but has to travel through the queue. */
export const ceMustRequest = (access: CeAccess, capability: CeCapability) =>
    ceCapability(access, capability) === "request";

/** True when the tier can annotate a queued item without deciding it. */
export const ceCanReview = (access: CeAccess, capability: CeCapability) => {
    const level = ceCapability(access, capability);
    return level === "review" || level === "yes";
};

/** True when the tier cannot touch the action in any form. */
export const ceBlocked = (access: CeAccess, capability: CeCapability) =>
    ceCapability(access, capability) === "no";

export const isCeManagement = (access: CeAccess) =>
    access.isCeStaff && access.tier === "management";

export const isCeSeniorOrAbove = (access: CeAccess) =>
    access.isCeStaff && tierAtLeast(access.tier, "senior");

// --------------------------------------------------------------------------
// Errors
// --------------------------------------------------------------------------

export class CeError extends Error {
    status: number;
    code: string;

    constructor(message: string, status = 400, code = "CE_ERROR") {
        super(message);
        this.name = "CeError";
        this.status = status;
        this.code = code;
    }
}

// An assertion signature only narrows when the binding carries an explicit
// type annotation, so the type is declared separately rather than inferred.
type CeAssertion = (
    condition: unknown,
    message: string,
    status?: number,
    code?: string,
) => asserts condition;

export const assertCe: CeAssertion = (
    condition,
    message,
    status = 400,
    code = "CE_ERROR",
) => {
    if (!condition) throw new CeError(message, status, code);
};

export const assertCapability = (
    access: CeAccess,
    capability: CeCapability,
    message?: string,
) => {
    if (ceCan(access, capability)) return;
    throw new CeError(
        message ??
            "Your CE tier cannot perform this action directly. Submit it to the request queue instead.",
        403,
        "CE_CAPABILITY_DENIED",
    );
};

// --------------------------------------------------------------------------
// Route guards
// --------------------------------------------------------------------------

export type CeGuardContext = {
    session: WebSession;
    sessionUser: SessionUserPayload;
    access: CeAccess;
};

const resolveContext = async (
    session: WebSession | null,
): Promise<CeGuardContext | null> => {
    if (!session) return null;
    const snapshot = await resolveStaffAccessSnapshot(session.user.id);
    const sessionUser = buildSessionUser(session);
    if (!sessionUser) return null;
    sessionUser.staffAccess = snapshot;
    return {
        session,
        sessionUser,
        access: resolveCeAccessFromSnapshot(snapshot),
    };
};

// Wrapped in .ce-surface because that is where the CE token layer lives,
// outside it, every var() below resolves to nothing and the card renders as
// bare text on the shell background.
//
// Takes the sentence rather than the tier: evaluateCeAccess already composes
// it, and the view layer carries it as the refusal's message, so deriving it
// twice would let the two surfaces word the same refusal differently.
const deniedBody = (message: string) => `
    <div class="ce-surface">
    <section class="ce-denied">
        <h1>Community Events access required</h1>
        <p>${message}</p>
        <a class="ce-btn ce-btn--primary" href="/staff">Back to staff hub</a>
    </section>
    </div>
`;

/**
 * The CE access decision as a VERDICT rather than a written response.
 *
 * requireCePage, requireCeApi and the extracted view loaders (src/views/) all
 * reduce to this. Phase 2/3 of docs/frontend-rebuild-plan.md called for exactly
 * this change: a guard that renders a page cannot be reused by a loader that
 * must not touch `res`, and a tier check that exists in two places is a tier
 * check that will diverge.
 */
export type CeAccessVerdict =
    | { ok: true; context: CeGuardContext }
    | { ok: false; reason: "anonymous"; loginUrl: string }
    | {
          ok: false;
          reason: "forbidden";
          /** The tier the area needs, or null when the department is missing. */
          requiredTier: CeTier | null;
          message: string;
          context: CeGuardContext;
      };

export const evaluateCeAccess = async (
    session: WebSession | null,
    /** Where to send an anonymous visitor back to after signing in. */
    returnTo: string,
    options: { minimumTier?: CeTier } = {},
): Promise<CeAccessVerdict> => {
    const context = await resolveContext(session);
    if (!context) {
        return {
            ok: false,
            reason: "anonymous",
            loginUrl: `/login/start?next=${encodeURIComponent(
                returnTo || "/staff/events",
            )}`,
        };
    }
    const minimum = options.minimumTier ?? "staff";
    if (
        !context.access.isCeStaff ||
        !tierAtLeast(context.access.tier, minimum)
    ) {
        const requiredTier = context.access.isCeStaff ? minimum : null;
        return {
            ok: false,
            reason: "forbidden",
            requiredTier,
            message: requiredTier
                ? `This area is limited to ${
                      requiredTier === "management"
                          ? "CE Management (CM+)"
                          : "CE Seniors (CS+)"
                  } and above.`
                : "Your staff enrolment does not include the Community Events department.",
            context,
        };
    }
    return { ok: true, context };
};

/**
 * The 403 page a CE refusal renders. Exported because two surfaces need the
 * same one: requireCePage below, and the page layer when a view loader returns
 * the refusal as data (src/routes/staff/events/_shell.ts).
 */
export const renderCeAccessDeniedPage = (input: {
    sessionUser: SessionUserPayload;
    showStaffNav: boolean;
    /** The refusal sentence, from the verdict. */
    message: string;
}) =>
    renderPage({
        title: "Community Events access required",
        description: "This area is restricted to the VinDevs CE team.",
        navActive: "/staff/events",
        sessionUser: input.sessionUser,
        showStaffNav: input.showStaffNav,
        body: `<link rel="stylesheet" href="/ux/ce-events.css?v=${CE_ASSET_VERSION}" />${deniedBody(
            input.message,
        )}`,
    });

export const requireCePage = async (
    req: Request,
    res: Response,
    options: { minimumTier?: CeTier } = {},
): Promise<CeGuardContext | null> => {
    const verdict = await evaluateCeAccess(
        resolveSessionFromRequest(req),
        req.originalUrl ?? "/staff/events",
        options,
    );
    if (!verdict.ok && verdict.reason === "anonymous") {
        res.redirect(verdict.loginUrl);
        return null;
    }
    if (!verdict.ok) {
        res.status(403).send(
            renderCeAccessDeniedPage({
                sessionUser: verdict.context.sessionUser,
                showStaffNav: hasAnyDepartment(
                    verdict.context.access.snapshot,
                ),
                message: verdict.message,
            }),
        );
        return null;
    }

    return verdict.context;
};

export const requireCeApi = async (
    req: Request,
    res: Response,
    options: { minimumTier?: CeTier } = {},
): Promise<CeGuardContext | null> => {
    const verdict = await evaluateCeAccess(
        resolveSessionFromRequest(req),
        req.originalUrl ?? "/staff/events",
        options,
    );
    if (!verdict.ok && verdict.reason === "anonymous") {
        res.status(401).json({
            success: false,
            error: "Authentication required.",
            code: "AUTH_REQUIRED",
        });
        return null;
    }
    if (!verdict.ok) {
        res.status(403).json({
            success: false,
            error: "Your CE tier does not cover this action.",
            code: "CE_TIER_REQUIRED",
        });
        return null;
    }

    return verdict.context;
};
