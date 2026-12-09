// POST /api/vinauth/reset — request a password reset link, as JSON.
//
// Answers identically whether or not an account exists, so this endpoint
// cannot be used to enumerate customers. Shares
// src/actions/vinauth/requestPasswordResetLink.ts with /vinauth/reset.

import type { Request, Response } from "express";
import {
    buildAnonymousActionContext,
    respondToApi,
} from "@/actions/_express";
import { requestPasswordResetLink } from "@/actions/vinauth/requestPasswordResetLink";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    return respondToApi(
        await requestPasswordResetLink(
            buildAnonymousActionContext(req, resolveSessionFromRequest(req)),
        ),
        req,
        res,
    );
}
