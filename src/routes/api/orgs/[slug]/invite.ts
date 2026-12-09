// POST /api/orgs/:slug/invite — invite a member by Discord ID, or mint a
// shareable invite link.
//
// Shares src/actions/organizations/inviteOrgMember.ts with the form at
// /organizations/:slug/invite. A 402 means the org's plan is out of seats or
// invites, which is a refusal the caller can act on.
//
// Phase 2 of docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import { buildActionContext, respondToApi } from "@/actions/_express";
import { inviteOrgMember } from "@/actions/organizations/inviteOrgMember";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    return respondToApi(
        await inviteOrgMember(buildActionContext(req, session)),
        req,
        res,
    );
}
