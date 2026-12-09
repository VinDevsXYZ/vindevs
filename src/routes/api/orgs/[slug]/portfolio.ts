// POST /api/orgs/:slug/portfolio — Create or update the organization's portfolio.
//
// Shares src/actions/organizations/manageOrgPortfolio.ts with the form at
// /organizations/:slug/portfolio. Phase 2 of docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import { buildActionContext, respondToApi } from "@/actions/_express";
import { manageOrgPortfolio } from "@/actions/organizations/manageOrgPortfolio";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    return respondToApi(
        await manageOrgPortfolio(buildActionContext(req, session)),
        req,
        res,
    );
}
