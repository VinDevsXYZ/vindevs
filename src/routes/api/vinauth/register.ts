// POST /api/vinauth/register — create an organization account, as JSON.
//
// Shares src/actions/vinauth/registerOrgAccount.ts with the form at
// /vinauth/register. Success is 201 and carries the verification link, which
// the caller shows to the freshly-signed-in owner; Express issues the session
// cookie here, as it does on the form path.
//
// Phase 2 of docs/frontend-rebuild-plan.md.

import type { Request, Response } from "express";
import {
    buildAnonymousActionContext,
    respondToApi,
} from "@/actions/_express";
import { registerOrgAccount } from "@/actions/vinauth/registerOrgAccount";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    return respondToApi(
        await registerOrgAccount(
            buildAnonymousActionContext(req, resolveSessionFromRequest(req)),
        ),
        req,
        res,
    );
}
