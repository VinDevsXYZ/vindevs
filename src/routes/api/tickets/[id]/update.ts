import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { updateTicketDetails } from "@/services/TicketService";
import { TicketType } from "@/../generated/prisma";
import { Prisma } from "@/utils/prisma";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";
import {
    canAccessStaffTicket,
    hasTicketStaffAccess,
} from "@/services/TicketAccessService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const access = await resolveStaffAccessSnapshot(session.user.id);
    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const isStaff = hasTicketStaffAccess(access, isSuperuser);

    if (!isStaff) {
        return res.status(403).json({ success: false, error: "Staff access required." });
    }

    const ticketId = req.params.id;
    if (!ticketId) {
        return res.status(400).json({ success: false, error: "Missing ticketId." });
    }

    const ticket = await Prisma.ticket.findUnique({ where: { id: ticketId } });
    if (!ticket) {
        return res.status(404).json({ success: false, error: "Ticket not found." });
    }

    if (!canAccessStaffTicket(ticket, access, isSuperuser)) {
        return res.status(403).json({
            success: false,
            error: "This ticket is outside your staff department's ticket queue.",
        });
    }

    const { title, description, type, subjectId, assignedQueue } = req.body ?? {};
    const trimmedTitle = typeof title === "string" ? title.trim() : "";
    const trimmedDescription = typeof description === "string" ? description.trim() : "";
    const trimmedQueue = typeof assignedQueue === "string" ? assignedQueue.trim() : "";
    const trimmedSubjectId = typeof subjectId === "string" ? subjectId.trim() : "";
    const nextType =
        typeof type === "string" && Object.values(TicketType).includes(type as TicketType)
            ? (type as TicketType)
            : undefined;

    if (
        typeof assignedQueue === "string" &&
        !canAccessStaffTicket(
            {
                type: nextType ?? ticket.type,
                assignedQueue: trimmedQueue || null,
            },
            access,
            isSuperuser
        )
    ) {
        return res.status(403).json({
            success: false,
            error: "You cannot route tickets to that queue.",
        });
    }

    if (
        !trimmedTitle &&
        !trimmedDescription &&
        !trimmedQueue &&
        typeof subjectId !== "string" &&
        !nextType
    ) {
        return res.status(400).json({ success: false, error: "No updates provided." });
    }

    const updated = await updateTicketDetails({
        ticketId,
        title: trimmedTitle ? trimmedTitle : undefined,
        description: trimmedDescription ? trimmedDescription : undefined,
        type: nextType,
        subjectId: typeof subjectId === "string" ? (trimmedSubjectId || null) : undefined,
        assignedQueue: typeof assignedQueue === "string" ? (trimmedQueue || null) : undefined,
    });

    return res.json({ success: true, ticket: updated });
}
