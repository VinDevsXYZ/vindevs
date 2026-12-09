// The write-path contract shared by the Express page forms and the JSON API.
//
// Phase 2 of docs/frontend-rebuild-plan.md. 21 page routes are the ONLY
// implementation of a write — org registration, invitation accept/decline, the
// /organizations/:slug/* settings forms, /staff/setup, /network/apply and the
// VinAuth credential flows — and Phase 3 deletes the files they live in. So
// each one moves here, and both surfaces call the same function:
//
//   src/routes/<page>.ts   POST → action → respondToPage()  (unchanged behaviour)
//   src/routes/api/<path>  POST → action → respondToApi()   (JSON, for Next.js)
//
// An action never touches `req` or `res`. That is what makes it callable from
// both, and later from a Next.js route handler proxying to this API.

import type { WebSession } from "@/services/AuthService/sessionStore";

export type ActionCsrf = {
    /** verifySessionMutationRequest(req, session.id) — token + session bound. */
    token: boolean;
    /** isSameOriginSessionMutation(req) — Origin/Referer check only. */
    sameOrigin: boolean;
};

export type ActionContext = {
    /** Non-null: the surface resolves the session and answers 401 itself. */
    session: WebSession;
    params: Record<string, string | undefined>;
    body: Record<string, unknown>;
    query: Record<string, string | undefined>;
    csrf: ActionCsrf;
    /**
     * For the per-route rate limiters, which are keyed by client IP. Carried
     * explicitly so an action never needs the request object; see
     * RouteRateLimiter.checkKey in src/middleware/security.ts.
     */
    clientIp: string;
};

/** Same shape as ActionContext, for the flows that run without a session. */
export type AnonymousActionContext = Omit<ActionContext, "session"> & {
    session: WebSession | null;
};

/**
 * The three outcomes the current handlers actually produce, named so the page
 * surface can keep answering exactly as it does today:
 *
 * - `ok`       → res.redirect(redirect), or JSON when there is no redirect
 * - `reject`   → res.status(status).json({ success: false, error })
 * - `invalid`  → res.redirect(`${redirect}?error=<message>`)
 *
 * `reject` is for a caller who should not have been able to send the request at
 * all (no session, not a member, bad token). `invalid` is for a caller who may
 * send it but got it wrong, which today is shown on the page rather than as
 * JSON. Collapsing the two would change the product's behaviour.
 */
export type ActionEffect =
    | { type: "issue-session"; sessionId: string }
    | { type: "clear-session" };

export type ActionResult =
    | {
          ok: true;
          /** Success status for the JSON surface. Defaults to 200. */
          status?: number;
          /**
           * Where the HTML form post lands next, always an internal path.
           * Absent when the action's caller did not ask for one — a few of
           * these endpoints answer JSON on success unless the form sent a
           * `redirect` field, and inventing a destination for them would
           * change what the product does.
           */
          redirect?: string;
          /**
           * Redirect status, when it must not be the default 302. Stripe
           * checkout uses 303 so the browser re-issues the navigation as a GET
           * after the form POST.
           */
          redirectStatus?: 301 | 302 | 303 | 307 | 308;
          /**
           * True when `redirect` leaves this site, which only the payment
           * handoff does. Named explicitly so an internal redirect can never
           * be an open redirect by accident.
           */
          external?: boolean;
          /** Extra fields for the JSON surface; ignored by the page surface. */
          data?: Record<string, unknown>;
          /**
           * Cookie work the action cannot do itself. Express is the only
           * issuer of session cookies (apps/web/AGENTS.md: the Next.js app
           * "reads vindevs_session and forwards it; it never sets or clears
           * it"), so an auth action creates the session and names the cookie
           * change here, and whichever surface ran it applies the same one.
           */
          effects?: ActionEffect[];
      }
    | {
          ok: false;
          kind: "reject";
          status: number;
          message: string;
          /**
           * Extra JSON fields on a refusal. Used by the paid-feature gates,
           * which answer 402 and name the billing page the caller should send
           * the org admin to — a refusal that does not say how to clear itself
           * is a dead end.
           */
          data?: Record<string, unknown>;
      }
    | {
          ok: false;
          kind: "invalid";
          /** The page to return to. The adapter appends ?error=<message>. */
          redirect: string;
          message: string;
          /** HTTP status for the JSON surface. Defaults to 400. */
          status?: number;
          /** Submitted values, for a surface that re-renders the form. */
          values?: Record<string, unknown>;
          /** Query key to use instead of "error". */
          errorKey?: string;
      }
    /**
     * Rendered by the page surface itself, because the response IS the form
     * again with an error on it (organizations/new, the VinAuth forms). The
     * JSON surface treats it as a 400.
     */
    | {
          ok: false;
          kind: "rerender";
          status: number;
          message: string;
          values?: Record<string, unknown>;
          /**
           * Per-field messages, for a form that marks up its own inputs rather
           * than showing one banner. /network/apply is the reason this exists:
           * its validator reports which answer is wrong, and collapsing that
           * into one sentence would lose what the applicant needs.
           */
          fields?: Record<string, string>;
          /** Free-form marker the page uses to pick which form to re-render. */
          variant?: string;
      };

export type Action<Ctx = ActionContext> = (
    ctx: Ctx,
) => Promise<ActionResult>;

export const reject = (
    status: number,
    message: string,
    data?: Record<string, unknown>,
): ActionResult => ({
    ok: false,
    kind: "reject",
    status,
    message,
    data,
});

export const invalid = (
    redirect: string,
    message: string,
    extra: { status?: number; values?: Record<string, unknown>; errorKey?: string } = {},
): ActionResult => ({
    ok: false,
    kind: "invalid",
    redirect,
    message,
    ...extra,
});

export const rerender = (
    status: number,
    message: string,
    extra: {
        values?: Record<string, unknown>;
        fields?: Record<string, string>;
        variant?: string;
    } = {},
): ActionResult => ({
    ok: false,
    kind: "rerender",
    status,
    message,
    ...extra,
});

export const done = (
    redirect: string | null | undefined,
    data?: Record<string, unknown>,
    effects?: ActionEffect[],
    status?: number,
): ActionResult => ({
    ok: true,
    redirect: redirect ?? undefined,
    data,
    effects,
    status,
});

/** A success whose destination is off-site: the payment handoff, and nothing
 *  else. Separate from done() so "external" is always a deliberate word in the
 *  action, never a property of whatever string reached `redirect`. */
export const handOff = (
    url: string,
    redirectStatus: 303 | 302 = 303,
    data?: Record<string, unknown>,
): ActionResult => ({
    ok: true,
    redirect: url,
    redirectStatus,
    external: true,
    data,
});
