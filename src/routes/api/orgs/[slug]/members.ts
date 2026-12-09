// POST /api/orgs/:slug/members — Remove, suspend, reinstate, or re-role one organization membership.
//
// Shares src/actions/organizations/manageOrgMember.ts with the form at
// /organizations/:slug/members. The privilege rules — a manager may never grant
// or act on a permission they do not hold themselves, and only the registered
// owner may move ownership — live in the action, so this surface cannot be a
// weaker door into the same write.
//
// Phase 2 of docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import { buildActionContext, respondToApi } from "@/actions/_express";
import { manageOrgMember } from "@/actions/organizations/manageOrgMember";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    return respondToApi(
        await manageOrgMember(buildActionContext(req, session)),
        req,
        res,
    );
}
