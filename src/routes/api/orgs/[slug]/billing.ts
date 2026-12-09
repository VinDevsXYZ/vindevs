// POST /api/orgs/:slug/billing — start a Stripe checkout for an org plan.
//
// Shares src/actions/organizations/startOrgPlanCheckout.ts with the form at
// /organizations/:slug/billing. On success the body carries Stripe's URL with
// `external: true`, because the caller must navigate the browser there rather
// than fetch it.
//
// Phase 2 of docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import { buildActionContext, respondToApi } from "@/actions/_express";
import { startOrgPlanCheckout } from "@/actions/organizations/startOrgPlanCheckout";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    return respondToApi(
        await startOrgPlanCheckout(buildActionContext(req, session)),
        req,
        res,
    );
}
