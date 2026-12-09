/**
 * Shared plumbing for the CE API.
 *
 * Every mutation goes through `guard`: session, CSRF, and a per-session rate
 * limit, in that order. Handlers below receive a context and return data; the
 * error shape is produced in one place so a client never has to guess.
 */

import type { Request, Response } from "express";
import {
    resolveSessionFromRequest,
    type WebSession,
} from "@/services/AuthService/sessionStore";
import { verifySessionMutationRequest } from "@/services/AuthService/csrf";
import {
    CeError,
    resolveCeAccess,
    type CeAccess,
    type CeTier,
} from "@/services/CommunityEventsService";

export const ok = (res: Response, data: Record<string, unknown> = {}) =>
    res.json({ success: true, ...data });

export const fail = (res: Response, status: number, error: string, code?: string) =>
    res.status(status).json({ success: false, error, ...(code ? { code } : {}) });

/**
 * Turns a thrown CeError into its intended status. Anything else is a bug on
 * our side and is reported as one rather than leaking an internal message.
 */
export const handleCeError = (res: Response, error: unknown, context: string) => {
    if (error instanceof CeError) {
        return fail(res, error.status, error.message, error.code);
    }
    console.error(`[ce-api] ${context}`, error);
    return fail(res, 500, "Something went wrong on our side. Nothing was saved. Try again.", "CE_INTERNAL");
};

// --------------------------------------------------------------------------
// Rate limiting
//
// A small in-process bucket. It is not a defence against a determined attacker
//, the session gate is, but it stops a stuck client or an impatient
// double-click from turning into fifty writes.
// --------------------------------------------------------------------------

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 60;
const buckets = new Map<string, { count: number; resetAt: number }>();

const rateLimited = (key: string) => {
    const now = Date.now();
    const bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
        buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
        if (buckets.size > 5000) {
            for (const [id, entry] of buckets) {
                if (entry.resetAt <= now) buckets.delete(id);
            }
        }
        return false;
    }

    bucket.count += 1;
    return bucket.count > MAX_PER_WINDOW;
};

// --------------------------------------------------------------------------
// Guards
// --------------------------------------------------------------------------

export type MemberContext = { session: WebSession; userId: string };
export type StaffContext = MemberContext & { access: CeAccess };

/** Signed-in member. Used by join, submit, vote, enter and claim. */
export const guardMember = async (
    req: Request,
    res: Response,
): Promise<MemberContext | null> => {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        fail(res, 401, "Sign in to continue.", "AUTH_REQUIRED");
        return null;
    }
    if (!verifySessionMutationRequest(req, session.id)) {
        fail(res, 403, "This request could not be verified. Reload the page and try again.", "CSRF_FAILED");
        return null;
    }
    if (rateLimited(session.user.id)) {
        fail(res, 429, "Slow down for a moment and try again.", "RATE_LIMITED");
        return null;
    }
    return { session, userId: session.user.id };
};

/** CE staff at or above a tier. */
export const guardStaff = async (
    req: Request,
    res: Response,
    minimumTier: CeTier = "staff",
): Promise<StaffContext | null> => {
    const member = await guardMember(req, res);
    if (!member) return null;

    const access = await resolveCeAccess(member.userId);
    const order: CeTier[] = ["staff", "senior", "management"];
    if (!access.isCeStaff || order.indexOf(access.tier) < order.indexOf(minimumTier)) {
        fail(res, 403, "Your CE tier does not cover this action.", "CE_TIER_REQUIRED");
        return null;
    }

    return { ...member, access };
};

// --------------------------------------------------------------------------
// Body helpers
// --------------------------------------------------------------------------

export const body = (req: Request) => (req.body ?? {}) as Record<string, unknown>;

export const readString = (value: unknown, fallback = "") =>
    typeof value === "string" ? value : value == null ? fallback : String(value);

export const readNumber = (value: unknown): number | null => {
    if (value === "" || value == null) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
};

export const readBoolean = (value: unknown) =>
    value === true || value === "true" || value === "on" || value === 1 || value === "1";

/** Comma or whitespace separated Discord ids from a single text input. */
export const readIdList = (value: unknown): string[] =>
    readString(value)
        .split(/[,\s]+/)
        .map((entry) => entry.trim())
        .filter(Boolean)
        .slice(0, 20);
