import type { Request, Response } from "express";
import { CeError, markAwardDelivered, retryAward } from "@/services/CommunityEventsService";
import { body, guardStaff, handleCeError, ok, readString } from "../../_util";

export async function POST(req: Request, res: Response) {
    const action = String(req.params.action ?? "");
    const awardId = String(req.params.awardId ?? "");
    const input = body(req);

    try {
        const context = await guardStaff(req, res, "senior");
        if (!context) return;

        if (action === "deliver") {
            await markAwardDelivered(context.access, awardId, readString(input.note));
            return ok(res, { message: "Marked as delivered." });
        }

        if (action === "retry") {
            const award = await retryAward(context.access, awardId);
            return ok(res, {
                message:
                    award.status === "DELIVERED"
                        ? "Delivered on retry."
                        : "Retried, but it still needs attention.",
            });
        }

        throw new CeError("Unknown action.", 404, "CE_UNKNOWN_ACTION");
    } catch (error) {
        return handleCeError(res, error, `prize action ${action}`);
    }
}
