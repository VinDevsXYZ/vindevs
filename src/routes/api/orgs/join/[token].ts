// POST /api/orgs/join/:token — accept an organization invite link.
//
// Shares src/actions/organizations/acceptInviteToken.ts with the form at
// /join/org/:token. Phase 2 of docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import { buildActionContext, respondToApi } from "@/actions/_express";
import { acceptInviteToken } from "@/actions/organizations/acceptInviteToken";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    return respondToApi(
        await acceptInviteToken(buildActionContext(req, session)),
        req,
        res,
    );
}
