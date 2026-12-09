import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { ClaimCodeError, redeemClaimCode } from "@/services/ClaimCodeService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    try {
        const result = await redeemClaimCode(session.user.id, req.body?.code);
        return res.json({
            success: true,
            result,
        });
    } catch (error: any) {
        const message = error?.message ?? "Unable to redeem claim code.";
        const status = error instanceof ClaimCodeError ? error.status : 500;
        return res.status(status).json({
            success: false,
            error: message,
            errorCode:
                error instanceof ClaimCodeError
                    ? error.errorCode
                    : "REDEMPTION_FAILED",
        });
    }
}
