// POST /api/staff/setup — save a guild's staff configuration, as JSON.
//
// Shares src/actions/staff/saveStaffSetup.ts with the form at /staff/setup:
// staff servers and log channels, department role mappings, reviewer roles,
// marketplace/verification/automod config, skill roles. Server owners may use
// it for their own guilds without a staff department, which is how a server
// becomes a staff server in the first place.
//
// Phase 2 of docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import { buildActionContext, respondToApi } from "@/actions/_express";
import { saveStaffSetup } from "@/actions/staff/saveStaffSetup";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        // 403, matching the form, rather than 401: this endpoint does not tell
        // an anonymous caller that signing in would reveal a staff surface.
        return res.status(403).json({ success: false, error: "Unauthorized" });
    }
    return respondToApi(
        await saveStaffSetup(buildActionContext(req, session)),
        req,
        res,
    );
}
