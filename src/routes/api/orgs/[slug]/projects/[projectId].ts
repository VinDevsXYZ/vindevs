// POST /api/orgs/:slug/projects/:projectId — rename a project, change its
// status, archive or restore it, or move a deal or document in or out.
//
// Shares src/actions/organizations/updateOrgProject.ts with the form at
// /organizations/:slug/projects/:projectId. Phase 2 of
// docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import { buildActionContext, respondToApi } from "@/actions/_express";
import { updateProject } from "@/actions/organizations/updateOrgProject";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    return respondToApi(
        await updateProject(buildActionContext(req, session)),
        req,
        res,
    );
}
