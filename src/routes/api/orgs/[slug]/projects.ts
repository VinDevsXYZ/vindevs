// POST /api/orgs/:slug/projects — Create a project inside an organization.
//
// Shares src/actions/organizations/createOrgProject.ts with the form at
// /organizations/:slug/projects. Phase 2 of docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import { buildActionContext, respondToApi } from "@/actions/_express";
import { createProject } from "@/actions/organizations/createOrgProject";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    return respondToApi(
        await createProject(buildActionContext(req, session)),
        req,
        res,
    );
}
