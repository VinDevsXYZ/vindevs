// The view-model contract shared by the Express page layer and the Next.js app.
//
// Phase 2 of docs/frontend-rebuild-plan.md: every page's data-fetching head
// moves into src/views/<page>.ts as a `load()` returning one of these results.
// The old page route renders it to HTML; /api/view/<path> serves the same
// object as JSON. One loader, two surfaces, so Phase 3 can delete the HTML
// surface without deleting the read logic.
//
// Nothing in this file may import src/utils/render.ts. The types below are
// deliberately structural duplicates of RenderOptions' metadata fields so that
// deleting the renderer in Phase 3 leaves this layer standing.

import type { Request, Response } from "express";
import type {
    SessionUserPayload,
    WebSession,
} from "@/services/AuthService/sessionStore";
import type { StaffAccessSnapshot } from "@/services/StaffService/permissions";
import type { PageCategory } from "@/utils/pageCategory";
import type { FunnelRequestContext } from "@/services/FunnelService";

export type ViewSocialImage = {
    url: string;
    alt?: string;
    width?: number;
    height?: number;
};

/** Structurally identical to render.ts's SeoOptions, owned by this layer. */
export type ViewSeo = {
    url?: string;
    siteName?: string;
    title?: string;
    description?: string;
    image?: ViewSocialImage;
    themeColor?: string;
    keywords?: string[];
    twitterHandle?: string;
    language?: string;
    robots?: string;
    type?: string;
    badge?: string;
};

/**
 * Everything the shell needs that is not page content: the <head>, the nav
 * state and the identity chrome. These are the metadata arguments of the
 * current renderPage() call, lifted out of the template.
 */
export type ViewShell = {
    title: string;
    description?: string;
    navActive?: string;
    pageCategory?: PageCategory;
    bodyClassName?: string;
    pageKey?: string;
    mainContainerClassName?: string;
    chrome?: "default" | "app" | "immersive";
    seo?: ViewSeo;
    sessionUser?: SessionUserPayload;
    showStaffNav?: boolean;
    staffAccess?: StaffAccessSnapshot | null;
    headExtra?: string;
    enableReactUx?: boolean;
};

/**
 * THE VIEW MODEL IS JSON.
 *
 * It is serialized by /api/view/<path> and parsed by the Next.js app, so a
 * `Set`, a `Map` or a class instance arrives as `{}` with nothing in it and no
 * error anywhere. Carry arrays instead and let the surface rebuild a Set if its
 * template wants one. `Date` survives as an ISO string, which is usually what a
 * page wants; a loader that needs a Date on the far side should say so in its
 * own type.
 *
 * This is not a style rule. The organization chrome carries a permission set
 * and a feature set, and silently emptying either one turns an access control
 * into an open door on the new surface while the old one keeps working.
 */
export type ViewEnvelope<Data> = {
    shell: ViewShell;
    data: Data;
};

/**
 * A loader's three possible outcomes. A gate that today writes a 403 page or
 * a redirect from inside the handler returns one of these instead, so the
 * verdict is data and both surfaces honour it the same way. A loader must
 * never touch `res`.
 */
export type ViewResult<Data> =
    | {
          kind: "view";
          status?: number;
          cacheControl?: string;
          envelope: ViewEnvelope<Data>;
      }
    | {
          kind: "redirect";
          status?: 301 | 302 | 303 | 307 | 308;
          location: string;
      }
    | {
          kind: "error";
          status: number;
          /** Stable machine code, e.g. "staff_forbidden", "not_found". */
          code: string;
          message: string;
          retryAfterSeconds?: number;
          /** Shell metadata for surfaces that render the error in-chrome. */
          shell?: Partial<ViewShell>;
      };

/**
 * What a loader is given. Built from the Express request by
 * src/views/_context.ts, and never the request itself: a loader that reaches
 * for `req` is a loader the Next.js app cannot call.
 */
export type ViewClientSignals = {
    ip: string;
    userAgent: string | null;
    deviceId: string | null;
    /** Coarse region from the edge, when the edge supplies one. */
    region: string | null;
};

export type ViewContext = {
    /** Resolved path, e.g. "/organizations/acme/members". */
    path: string;
    /** Route params as the file router resolved them. */
    params: Record<string, string | undefined>;
    query: Record<string, string | string[] | undefined>;
    session: WebSession | null;
    sessionUser: SessionUserPayload | undefined;
    /** session?.staffGuilds?.length — the top-nav staff affordance. */
    showStaffNav: boolean;
    /** The request origin, for buildAbsoluteUrl-equivalent canonical URLs. */
    origin: string;
    /**
     * The growth cookies and attribution the funnel emitters read off a
     * request. Carried here so a loader can record a gate impression without
     * touching `req` — see readFunnelRequestContext.
     */
    growth: FunnelRequestContext;
    /**
     * The URL this request arrived at, including the query string, which the
     * gate instrumentation records. `path` is the resolved route path and is
     * not the same thing.
     */
    originalUrl: string;
    /**
     * The visitor signals the security surfaces are keyed on: the client IP,
     * the user agent, the device fingerprint and the resolved region.
     *
     * Resolved once from the request, because a loader cannot read headers and
     * these are not optional on the pages that need them — /appeals decides
     * whether an access pause applies to THIS visitor, and getting the
     * fingerprint wrong there either shows a ban to the wrong person or hides
     * one from the right one.
     */
    client: ViewClientSignals;
    /**
     * Request cookies, for the few reads that are keyed on one — the tester
     * agreement, for instance, which is recorded per machine rather than per
     * account.
     *
     * NOT for authentication. The session is already resolved into `session`,
     * and a loader that re-read `vindevs_session` itself would be a second
     * session resolver: duplicate cookie variants are the documented cause of
     * the recurring logout loop, and one more reader of them is one more place
     * for that to come back.
     */
    cookies: Record<string, string>;
    /** Set when the caller is /api/view rather than the HTML page route. */
    surface: "page" | "api";
};

export type ViewLoader<Data = unknown> = (
    ctx: ViewContext,
) => Promise<ViewResult<Data>>;

/** Narrowing helper for page routes that only proceed on a rendered view. */
export const isViewOk = <Data>(
    result: ViewResult<Data>,
): result is Extract<ViewResult<Data>, { kind: "view" }> =>
    result.kind === "view";

/**
 * Applies a loader's non-`view` outcomes to an Express response, so the ~179
 * page routes do not each re-implement redirect/error handling. Returns true
 * when the response has been sent and the caller must stop.
 */
export const applyNonViewResult = (
    result: ViewResult<unknown>,
    res: Response,
    renderError: (
        error: Extract<ViewResult<unknown>, { kind: "error" }>,
    ) => string,
): boolean => {
    if (result.kind === "redirect") {
        res.redirect(result.status ?? 302, result.location);
        return true;
    }
    if (result.kind === "error") {
        res.status(result.status).send(renderError(result));
        return true;
    }
    return false;
};

export type { Request as ViewRequest };
