// GET /api/view/<any page path> — the view model for that page, as JSON.
//
// This is the seam the Next.js app reads through (apps/web/AGENTS.md: "Page
// data comes from /api/view/<path>, which returns a typed view model"). It
// dispatches to src/views/<path>.ts, which is the same loader the Express page
// route calls, so the two surfaces cannot drift.
//
// Phase 2 of docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import { logError } from "@/utils/logger";
import { buildViewContext } from "@/views/_context";
import { loadViewModule, matchView } from "@/views/_registry";

export async function GET(req: Request, res: Response) {
    // Match the raw path so the registry decodes each parameter once, just
    // like Express does for the page route.
    const viewPath = req.path.slice("/api/view".length).replace(/\/{2,}/g, "/") || "/";

    const match = matchView(viewPath);
    if (!match) {
        res.setHeader("Cache-Control", "no-store, private");
        return res.status(404).json({
            kind: "error",
            status: 404,
            code: "no_view",
            message: `No view model is registered for ${viewPath}.`,
        });
    }

    const ctx = buildViewContext(req, {
        surface: "api",
        path: viewPath,
        params: match.params,
        // The page path this call stands in for, carrying the caller's query
        // string — not /api/view/..., which no visitor ever saw.
        originalUrl: `${viewPath}${
            req.originalUrl.includes("?")
                ? `?${req.originalUrl.split("?").slice(1).join("?")}`
                : ""
        }`,
    });

    let result;
    try {
        const load = await loadViewModule(match.entry);
        result = await load(ctx);
    } catch (error) {
        logError(
            `[api/view] ${viewPath} loader failed: ${
                error instanceof Error ? error.message : String(error)
            }`,
        );
        res.setHeader("Cache-Control", "no-store, private");
        return res.status(500).json({
            kind: "error",
            status: 500,
            code: "loader_failed",
            message: "The view model could not be built.",
        });
    }

    // A session-bearing response is never cacheable by a shared proxy, whatever
    // the loader asked for.
    const cacheControl = ctx.session
        ? "no-store, private"
        : (result.kind === "view" && result.cacheControl) || "no-store";
    res.setHeader("Cache-Control", cacheControl);
    res.setHeader("X-View-Pattern", match.entry.url);

    if (result.kind === "redirect") {
        // Deliberately 200, not 30x. The caller is a server-side fetch in the
        // Next.js app, which has to ISSUE this redirect to the browser; if we
        // answered with a real redirect its fetch would follow it here and the
        // browser's URL would never change.
        return res.status(200).json(result);
    }

    if (result.kind === "error") {
        if (result.retryAfterSeconds !== undefined) {
            res.setHeader("Retry-After", String(result.retryAfterSeconds));
        }
        return res.status(result.status).json(result);
    }

    return res.status(result.status ?? 200).json({
        kind: "view",
        status: result.status ?? 200,
        pattern: match.entry.url,
        shell: result.envelope.shell,
        data: result.envelope.data,
    });
}
