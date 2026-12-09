// POST /api/orgs/create — create an organization, as JSON.
//
// Shares src/actions/organizations/createOrg.ts with the form at
// /organizations/new. A 400 whose body names the tier ceiling is the
// "you already own a free Workroom" case; the HTML surface renders that as a
// different page, which is a presentation choice, not a different outcome.
//
// Phase 2 of docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import { buildActionContext, respondToApi } from "@/actions/_express";
import { createOrg } from "@/actions/organizations/createOrg";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    return respondToApi(
        await createOrg(buildActionContext(req, session)),
        req,
        res,
    );
}
