import type { Request, Response } from "express";
import {
    CeError,
    decideRequest,
    reviewRequest,
    withdrawRequest,
} from "@/services/CommunityEventsService";
import { body, guardStaff, handleCeError, ok, readBoolean, readString } from "../../_util";

export async function POST(req: Request, res: Response) {
    const action = String(req.params.action ?? "");
    const requestId = String(req.params.requestId ?? "");
    const input = body(req);

    try {
        if (action === "withdraw") {
            const context = await guardStaff(req, res);
            if (!context) return;
            await withdrawRequest(context.access, requestId);
            return ok(res, { message: "Request withdrawn." });
        }

        if (action === "review") {
            const context = await guardStaff(req, res, "senior");
            if (!context) return;
            await reviewRequest(context.access, requestId, {
                note: readString(input.note),
                flagged: readBoolean(input.flagged),
            });
            return ok(res, {
                message: readBoolean(input.flagged) ? "Flagged for the requester." : "Marked as reviewed.",
            });
        }

        if (action === "decide") {
            const context = await guardStaff(req, res, "management");
            if (!context) return;
            const approve = readBoolean(input.approve);
            const result = await decideRequest(context.access, requestId, {
                approve,
                note: readString(input.note),
            });
            return ok(res, {
                message: approve
                    ? result.created
                        ? "Approved. The event has been created."
                        : "Approved and applied."
                    : "Request denied.",
                eventId: result.created ?? null,
            });
        }

        throw new CeError("Unknown action.", 404, "CE_UNKNOWN_ACTION");
    } catch (error) {
        return handleCeError(res, error, `request action ${action}`);
    }
}
