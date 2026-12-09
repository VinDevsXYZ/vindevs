import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    adjustCommunityImprovementReward,
    CommunityImprovementError,
    revokeCommunityImprovementReward,
} from "@/services/CommunityImprovementEventService";

const sendError = (res: Response, error: unknown, fallback: string) => {
    const status =
        error instanceof CommunityImprovementError ? error.status : 500;
    const message = error instanceof Error ? error.message : fallback;
    return res.status(status).json({
        success: false,
        error: message,
        code:
            error instanceof CommunityImprovementError
                ? error.code
                : "COMMUNITY_IMPROVEMENT_ERROR",
    });
};

export async function PATCH(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }
    const rewardId = String(req.params.rewardId ?? "").trim();
    if (!rewardId) {
        return res.status(400).json({
            success: false,
            error: "Reward id is required.",
        });
    }

    try {
        const action =
            typeof req.body?.action === "string"
                ? req.body.action.trim().toLowerCase()
                : "";
        const reward =
            action === "revoke"
                ? await revokeCommunityImprovementReward(
                      session.user.id,
                      rewardId,
                      req.body?.reason
                  )
                : await adjustCommunityImprovementReward(
                      session.user.id,
                      rewardId,
                      req.body?.amount,
                      req.body?.reason,
                      req.body?.overridePool
                  );
        return res.json({ success: true, reward });
    } catch (error) {
        return sendError(res, error, "Unable to update reward.");
    }
}
