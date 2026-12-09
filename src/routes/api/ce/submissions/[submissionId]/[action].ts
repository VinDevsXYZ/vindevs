import type { Request, Response } from "express";
import {
    CeError,
    moderateSubmission,
    withdrawSubmission,
} from "@/services/CommunityEventsService";
import { body, guardMember, guardStaff, handleCeError, ok, readString } from "../../_util";

export async function POST(req: Request, res: Response) {
    const action = String(req.params.action ?? "");
    const submissionId = String(req.params.submissionId ?? "");
    const input = body(req);

    try {
        if (action === "withdraw") {
            const member = await guardMember(req, res);
            if (!member) return;
            await withdrawSubmission(member.userId, submissionId);
            return ok(res, { message: "Your entry has been withdrawn." });
        }

        if (action === "moderate") {
            const context = await guardStaff(req, res);
            if (!context) return;

            const status = readString(input.status);
            if (!["APPROVED", "REJECTED", "PENDING"].includes(status)) {
                throw new CeError("Unknown moderation status.", 400, "CE_BAD_STATUS");
            }

            await moderateSubmission(context.access, submissionId, {
                status: status as "APPROVED" | "REJECTED" | "PENDING",
                note: readString(input.note),
            });

            return ok(res, { message: `Entry ${status.toLowerCase()}.` });
        }

        throw new CeError("Unknown action.", 404, "CE_UNKNOWN_ACTION");
    } catch (error) {
        return handleCeError(res, error, `submission action ${action}`);
    }
}
