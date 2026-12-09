// POST /api/auth/logout — revoke the session and clear its cookies.
//
// Shares src/actions/auth/signOut.ts with the form at /login/logout. Phase 2 of
// docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import {
    buildAnonymousActionContext,
    respondToApi,
} from "@/actions/_express";
import { signOut } from "@/actions/auth/signOut";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    return respondToApi(
        await signOut(
            buildAnonymousActionContext(req, resolveSessionFromRequest(req)),
        ),
        req,
        res,
    );
}
