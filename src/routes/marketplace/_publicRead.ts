import type { Response } from "express";
import { renderPage } from "@utils/render";
import type { ViewResult } from "@/views/_types";

export const renderMarketplaceRateLimit = (
    res: Response,
    result: Extract<ViewResult<unknown>, { kind: "error" }>,
) => {
    if (result.retryAfterSeconds !== undefined) {
        res.setHeader("Retry-After", String(result.retryAfterSeconds));
    }
    return res.status(result.status).send(
        renderPage({
            title: "Too many requests",
            ...result.shell,
            body: `<section class="panel"><h2>Too many requests</h2><p class="subtle">Give it a moment and reload this page.</p></section>`,
        }),
    );
};
