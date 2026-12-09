// POST /api/network/apply — submit a Guild/Partner network application.
//
// Shares src/actions/network/submitNetworkApplication.ts with the form at
// /network/apply. A 400 carries `fields`, one message per bad answer, which is
// what the form marks its inputs up from.
//
// Phase 2 of docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import { buildActionContext, respondToApi } from "@/actions/_express";
import { submitNetworkApplication } from "@/actions/network/submitNetworkApplication";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        // Submitting binds a community to the network rules, so it needs a real
        // account; reading the form does not.
        return res.status(401).json({ success: false, error: "Not signed in." });
    }
    return respondToApi(
        await submitNetworkApplication(buildActionContext(req, session)),
        req,
        res,
    );
}
