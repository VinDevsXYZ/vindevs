import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { Prisma } from "@/utils/prisma";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";
import {
    canAccessStaffTicket,
    hasTicketStaffAccess,
} from "@/services/TicketAccessService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Unauthorized." });
    }

    const access = await resolveStaffAccessSnapshot(session.user.id);
    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const isAuthorized = hasTicketStaffAccess(access, isSuperuser);
    if (!isAuthorized) {
        return res.status(403).json({ success: false, error: "Forbidden." });
    }

    const ticketId = req.params.id;
    if (!ticketId) {
        return res.status(400).json({ success: false, error: "Missing ticket id." });
    }

    const turnOwnerId =
        typeof req.body?.turnOwnerId === "string" && req.body.turnOwnerId.trim().length
            ? req.body.turnOwnerId.trim()
            : null;

    try {
        const current = await Prisma.ticket.findUnique({
            where: { id: ticketId },
            select: { assignedQueue: true, type: true },
        });
        if (!current) {
            return res.status(404).json({
                success: false,
                error: "Ticket not found.",
            });
        }

        if (!canAccessStaffTicket(current, access, isSuperuser)) {
            return res.status(403).json({
                success: false,
                error: "This ticket is outside your staff department's ticket queue.",
            });
        }

        const ticket = await Prisma.ticket.update({
            where: { id: ticketId },
            data: {
                turnOwnerId,
                turnUpdatedAt: turnOwnerId ? new Date() : null,
            },
        });

        return res.json({ success: true, ticket });
    } catch (error) {
        console.error("Failed to update ticket turn:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to update ticket turn.",
        });
    }
}
