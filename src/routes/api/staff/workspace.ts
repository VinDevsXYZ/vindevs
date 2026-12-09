// POST /api/staff/workspace — the staff workspace's writes, as JSON.
//
// Shares src/actions/staff/runStaffWorkspaceAction.ts with the form at
// /staff/workspace: leave requests and reviews, quota rules, promotions,
// punishments, evaluations, suggestions, votes and anonymous reports. The
// per-branch leader checks live in the action, so this surface is not a weaker
// door into the same writes.
//
// Phase 2 of docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import { buildActionContext, respondToApi } from "@/actions/_express";
import { runStaffWorkspaceAction } from "@/actions/staff/runStaffWorkspaceAction";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    return respondToApi(
        await runStaffWorkspaceAction(buildActionContext(req, session)),
        req,
        res,
    );
}
