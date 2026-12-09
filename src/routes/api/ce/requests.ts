import type { Request, Response } from "express";
import { submitEventRequest } from "@/services/CommunityEventsService";
import { body, guardStaff, handleCeError, ok, readNumber, readString } from "./_util";

/** Raise an event request. Open to every CE tier. */
export async function POST(req: Request, res: Response) {
    const context = await guardStaff(req, res);
    if (!context) return;

    const input = body(req);

    try {
        const request = await submitEventRequest(context.access, {
            title: readString(input.title),
            type: readString(input.type) === "COMMUNITY" ? "COMMUNITY" : "SUBMISSION",
            proposedStartAt: readString(input.proposedStartAt) || null,
            proposedEndAt: readString(input.proposedEndAt) || null,
            description: readString(input.description),
            rules: readString(input.rules),
            prizeDetail: readString(input.prizeDetail),
            prizeKind: readString(input.prizeKind) || "VINYLS",
            prizeAmount: readNumber(input.prizeAmount),
            budgetNote: readString(input.budgetNote),
        });

        return ok(res, { requestId: request.id, message: "Request submitted." });
    } catch (error) {
        return handleCeError(res, error, "submit event request");
    }
}
