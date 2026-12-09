// POST /organizations/switch — kept for URL parity.
//
// The implementation moved to src/actions/organizations/switchActiveOrg.ts and
// its JSON home is /api/orgs/switch (Phase 2 of
// docs/frontend-rebuild-plan.md). This path stays because the account menu's
// form in utils/render.ts posts to it, and because a URL that has been live is
// not moved during a redesign. Delete it with the rest of the page layer in
// Phase 3, once the form posts to the API path.

import type { Request, Response } from "express";
import { buildActionContext, respondToPage } from "@/actions/_express";
import { switchActiveOrg } from "@/actions/organizations/switchActiveOrg";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    respondToPage(
        await switchActiveOrg(buildActionContext(req, session)),
        req,
        res,
    );
}
