// POST /api/vinauth/reset/:token — set a new password from a reset token.
//
// Shares src/actions/vinauth/completePasswordReset.ts with
// /vinauth/reset/:token. Every existing session for the principal is revoked on
// success, so a stolen session cannot outlive the reset.

import type { Request, Response } from "express";
import {
    buildAnonymousActionContext,
    respondToApi,
} from "@/actions/_express";
import { completePasswordReset } from "@/actions/vinauth/completePasswordReset";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    return respondToApi(
        await completePasswordReset(
            buildAnonymousActionContext(req, resolveSessionFromRequest(req)),
        ),
        req,
        res,
    );
}
