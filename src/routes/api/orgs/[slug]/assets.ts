// POST /api/orgs/:slug/assets — Attach one of the caller's own asset listings to the organization.
//
// Shares src/actions/organizations/attachOrgAsset.ts with the form at
// /organizations/:slug/assets. Phase 2 of docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import { buildActionContext, respondToApi } from "@/actions/_express";
import { attachOrgAsset } from "@/actions/organizations/attachOrgAsset";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    return respondToApi(
        await attachOrgAsset(buildActionContext(req, session)),
        req,
        res,
    );
}
