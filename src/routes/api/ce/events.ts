import type { Request, Response } from "express";
import { createEventDraft } from "@/services/CommunityEventsService";
import {
    body,
    guardStaff,
    handleCeError,
    ok,
    readIdList,
    readNumber,
    readString,
} from "./_util";

/** Create a full event draft. Senior and above. */
export async function POST(req: Request, res: Response) {
    const context = await guardStaff(req, res, "senior");
    if (!context) return;

    const input = body(req);

    try {
        const event = await createEventDraft(context.access, {
            title: readString(input.title),
            summary: readString(input.summary),
            type: readString(input.type) === "SUBMISSION" ? "SUBMISSION" : "COMMUNITY",
            visibility: readString(input.visibility) === "STAFF_ONLY" ? "STAFF_ONLY" : "PUBLIC",
            hostId: readString(input.hostId) || context.userId,
            coHostIds: readIdList(input.coHostIds),
            startAt: input.startAt,
            endAt: input.endAt,
            prizeKind: (readString(input.prizeKind) || "VINYLS") as never,
            prizeAmount: readNumber(input.prizeAmount),
            prizeDetail: readString(input.prizeDetail) || null,
            winnersCount: readNumber(input.winnersCount) ?? 3,
        });

        return ok(res, {
            eventId: event.id,
            redirect: `/staff/events/${event.id}`,
            message: "Draft created.",
        });
    } catch (error) {
        return handleCeError(res, error, "create event draft");
    }
}
