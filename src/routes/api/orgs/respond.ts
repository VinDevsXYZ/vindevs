// POST /api/orgs/respond — accept or decline a pending org invitation.
//
// The JSON home of the action that used to live only at the page path
// /organizations/respond. Phase 2 of docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import { buildActionContext, respondToApi } from "@/actions/_express";
import { respondToInvitation } from "@/actions/organizations/respondToInvitation";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    return respondToApi(
        await respondToInvitation(buildActionContext(req, session)),
        req,
        res,
    );
}
