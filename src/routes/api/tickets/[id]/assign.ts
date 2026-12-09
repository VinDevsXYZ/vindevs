import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { assignTicket } from "@/services/TicketService";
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

    const assigneeId =
        typeof req.body?.assigneeId === "string" && req.body.assigneeId.length
            ? req.body.assigneeId
            : session.user.id;
    const role = typeof req.body?.role === "string" ? req.body.role : null;

    const assignment = await assignTicket({
        ticketId,
        assigneeId,
        role,
    });

    return res.json({ success: true, assignment });
}
