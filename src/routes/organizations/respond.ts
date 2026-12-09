// POST /organizations/respond — kept for URL parity.
//
// The implementation moved to
// src/actions/organizations/respondToInvitation.ts and its JSON home is
// /api/orgs/respond (Phase 2 of docs/frontend-rebuild-plan.md). This path stays
// because the invitation form on /organizations posts to it.

import type { Request, Response } from "express";
import { buildActionContext, respondToPage } from "@/actions/_express";
import { respondToInvitation } from "@/actions/organizations/respondToInvitation";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    respondToPage(
        await respondToInvitation(buildActionContext(req, session)),
        req,
        res,
    );
}
