import type { Request, Response } from "express";
import { Prisma } from "@/utils/prisma";
import {
    assertCanEditEvent,
    requireEvent,
    updateTriggerAnnouncement,
} from "@/services/CommunityEventsService";
import { body, guardStaff, handleCeError, ok, readString } from "../../../_util";

/** Edit the announcement copy on a pending trigger. */
export async function PATCH(req: Request, res: Response) {
    const context = await guardStaff(req, res);
    if (!context) return;

    const eventId = String(req.params.eventId ?? "");
    const triggerId = String(req.params.triggerId ?? "");
    const input = body(req);

    try {
        const event = await requireEvent(eventId);
        assertCanEditEvent(context.access, event);

        const trigger = await Prisma.ceEventTrigger.findUnique({ where: { id: triggerId } });
        if (!trigger || trigger.eventId !== eventId) {
            return res
                .status(404)
                .json({ success: false, error: "That trigger is not on this event." });
        }
        if (trigger.status !== "PENDING") {
            return res
                .status(409)
                .json({ success: false, error: "This trigger has already fired." });
        }

        await updateTriggerAnnouncement(triggerId, {
            announcementMarkdown: readString(input.announcementMarkdown) || null,
            discordChannelId: "discordChannelId" in input ? readString(input.discordChannelId) : undefined,
        });

        return ok(res, { message: "Announcement saved." });
    } catch (error) {
        return handleCeError(res, error, "update trigger");
    }
}
