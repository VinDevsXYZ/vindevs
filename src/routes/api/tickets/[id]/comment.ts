import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { addTicketComment } from "@/services/TicketService";
import { Prisma } from "@/utils/prisma";
import { sanitizeUserText } from "@/utils/textFilter";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";
import {
    canAccessStaffTicket,
    hasTicketStaffAccess,
} from "@/services/TicketAccessService";

const parseAttachments = (input: unknown): string[] =>
    Array.isArray(input)
        ? input
              .map((v) => (typeof v === "string" ? v.trim() : ""))
              .filter(Boolean)
        : typeof input === "string"
        ? input.split(/[,\\s]+/).map((v) => v.trim()).filter(Boolean)
        : [];

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const ticketId = req.params.id;
    const { body, attachments } = req.body ?? {};

    if (!ticketId || !body) {
        return res.status(400).json({ success: false, error: "Missing ticketId or body." });
    }

    const ticket = await Prisma.ticket.findUnique({
        where: { id: ticketId },
        select: { createdById: true, subjectId: true, assignedQueue: true, turnOwnerId: true },
    });

    if (!ticket) {
        return res.status(404).json({ success: false, error: "Ticket not found." });
    }

    const access = await resolveStaffAccessSnapshot(session.user.id);
    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const isStaff = hasTicketStaffAccess(access, isSuperuser);

    const isAssetDispute = ticket.assignedQueue === "asset-dispute";
    const isParticipant =
        ticket.createdById === session.user.id ||
        ticket.subjectId === session.user.id;

    if (
        !isStaff &&
        (isAssetDispute ? !isParticipant : ticket.createdById !== session.user.id)
    ) {
        return res.status(403).json({ success: false, error: "Forbidden." });
    }

    if (
        isStaff &&
        !isParticipant &&
        !canAccessStaffTicket(ticket, access, isSuperuser)
    ) {
        return res.status(403).json({
            success: false,
            error: "This ticket is outside your staff department's ticket queue.",
        });
    }

    if (
        isAssetDispute &&
        !isStaff &&
        ticket.turnOwnerId &&
        ticket.turnOwnerId !== session.user.id
    ) {
        return res.status(403).json({
            success: false,
            error: "Awaiting staff to switch the turn.",
        });
    }

    const sanitizedBody = sanitizeUserText(String(body));

    const comment = await addTicketComment({
        ticketId,
        authorId: session.user.id,
        body: sanitizedBody,
        attachments: parseAttachments(attachments),
    });

    return res.json({ success: true, comment });
}
