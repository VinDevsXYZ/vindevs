// The page surface's answer to a marketplace gate verdict.
//
// The four walled pages used to build this response inline. Phase 2 of
// docs/frontend-rebuild-plan.md moves the DECISION into
// src/views/marketplace/_gate.ts — including the funnel impression, so it
// cannot be forgotten by a second surface — and this turns the verdict back
// into the identical page.

import type { Request, Response } from "express";
import {
    MARKETPLACE_GATE_ROBOTS,
    renderMarketplaceDiscordGate,
} from "@/services/AuthService/marketplaceAccess";
import { renderPage } from "@/utils/render";
import type { ViewResult } from "@/views/_types";

/** Returns true when it has answered and the caller must stop. */
export const respondMarketplaceNonView = (
    result: ViewResult<unknown>,
    req: Request,
    res: Response,
    fallbackPath: string,
): boolean => {
    if (result.kind === "redirect") {
        res.redirect(result.status ?? 302, result.location);
        return true;
    }
    if (result.kind === "error") {
        if (result.code !== "marketplace_gate") {
            res.status(result.status).send(result.message);
            return true;
        }
        // A wall is not content: the status plus a head-level noindex keeps
        // this page out of the index instead of publishing a dead end.
        res.status(result.status).send(
            renderPage({
                title: result.shell?.title ?? "Marketplace",
                navActive: "/marketplace",
                sessionUser: result.shell?.sessionUser,
                showStaffNav: Boolean(result.shell?.showStaffNav),
                body: renderMarketplaceDiscordGate(
                    req.originalUrl || fallbackPath,
                ),
                seo: { robots: MARKETPLACE_GATE_ROBOTS },
            }),
        );
        return true;
    }
    return false;
};
