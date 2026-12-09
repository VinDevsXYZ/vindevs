import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { fetchModeratorSignature } from "@/services/ModerationInterventionService";
import { closeTicket, updateTicketStatus } from "@/services/TicketService";
import { TicketStatus } from "@/../generated/prisma";
import { Prisma } from "@/utils/prisma";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";
import {
    canAccessStaffTicket,
    hasTicketStaffAccess,
    normalizeTicketQueue,
} from "@/services/TicketAccessService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const ticketId = req.params.id;
    const status = req.body?.status as TicketStatus | undefined;

    if (!ticketId || !status) {
        return res.status(400).json({ success: false, error: "Missing ticketId or status." });
    }

    if (!Object.values(TicketStatus).includes(status)) {
        return res.status(400).json({ success: false, error: "Invalid status." });
    }

    const ticket = await Prisma.ticket.findUnique({ where: { id: ticketId } });
    if (!ticket) {
        return res.status(404).json({ success: false, error: "Ticket not found." });
    }

    const access = await resolveStaffAccessSnapshot(session.user.id);
    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const isStaff = hasTicketStaffAccess(access, isSuperuser);

    if (!isStaff && ticket.createdById !== session.user.id) {
        return res.status(403).json({ success: false, error: "Forbidden." });
    }

    if (
        normalizeTicketQueue(ticket.assignedQueue) === "asset-dispute" &&
        !canAccessStaffTicket(ticket, access, isSuperuser)
    ) {
        return res.status(403).json({
            success: false,
            error: "Marketplace or Scam Investigation access required.",
        });
    }

    if (
        isStaff &&
        ticket.createdById !== session.user.id &&
        !canAccessStaffTicket(ticket, access, isSuperuser)
    ) {
        return res.status(403).json({
            success: false,
            error: "This ticket is outside your staff department's ticket queue.",
        });
    }

    if (!isStaff && status === TicketStatus.IN_REVIEW) {
        return res.status(403).json({
            success: false,
            error: "Only staff can move tickets into review.",
        });
    }

    if (status === TicketStatus.CLOSED) {
        const requiresSignature =
            ticket.assignedQueue?.toLowerCase().includes("management") ?? false;

        let signatureIdToUse: string | null = null;
        if (requiresSignature) {
            if (!isStaff) {
                return res.status(403).json({
                    success: false,
                    error: "Staff approval required to close management tickets.",
                });
            }
            const managementSignatureId = req.body?.managementSignatureId;
            if (typeof managementSignatureId === "string" && managementSignatureId.length) {
                signatureIdToUse = managementSignatureId;
            } else {
                const signature = await fetchModeratorSignature(session.user.id);
                if (!signature) {
                    return res.status(400).json({
                        success: false,
                        error: "Management signature required. Please save one at /staff/signature.",
                    });
                }
                signatureIdToUse = signature.id;
            }
        }

        await closeTicket({
            ticketId,
            closedById: session.user.id,
            managementSignatureId: signatureIdToUse,
        });

        return res.json({ success: true });
    }

    await updateTicketStatus({ ticketId, status });
    return res.json({ success: true });
}
