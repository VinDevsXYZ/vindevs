// POST /api/vinauth/login — organization email + password sign-in, as JSON.
//
// The JSON home of src/actions/vinauth/signInWithOrgCredentials.ts. The HTML
// form at /vinauth/login calls the same action. Express issues the session
// cookie on both paths (apps/web/AGENTS.md: the Next.js app never sets it).
//
// Phase 2 of docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import {
    buildAnonymousActionContext,
    respondToApi,
} from "@/actions/_express";
import { signInWithOrgCredentials } from "@/actions/vinauth/signInWithOrgCredentials";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    return respondToApi(
        await signInWithOrgCredentials(
            buildAnonymousActionContext(req, resolveSessionFromRequest(req)),
        ),
        req,
        res,
    );
}
