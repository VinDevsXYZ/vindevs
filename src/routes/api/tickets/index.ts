import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { createTicket, listTickets } from "@/services/TicketService";
import { TicketStatus, TicketType } from "@/../generated/prisma";
import { sanitizeUserText } from "@/utils/textFilter";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";
import { recordEngagementEvent } from "@/services/EngagementGiveawayService";
import {
    canAccessStaffTicket,
    hasTicketStaffAccess,
} from "@/services/TicketAccessService";

const parseAttachments = (input: unknown): string[] => {
    if (!input) return [];
    if (Array.isArray(input)) {
        return input
            .map((v) => (typeof v === "string" ? v.trim() : ""))
            .filter(Boolean);
    }
    if (typeof input === "string") {
        return input
            .split(/[,\\s]+/)
            .map((v) => v.trim())
            .filter(Boolean);
    }
    return [];
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const status = req.query.status as TicketStatus | undefined;
    const type = req.query.type as TicketType | undefined;
    const queue = typeof req.query.queue === "string" ? req.query.queue : undefined;
    const searchQuery =
        typeof req.query.q === "string" ? req.query.q.trim() : undefined;
    const mine = req.query.mine === "true";
    const access = await resolveStaffAccessSnapshot(session.user.id);
    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const isStaff = hasTicketStaffAccess(access, isSuperuser);
    let createdById: string | undefined;

    if (!isStaff || mine) {
        createdById = session.user.id;
    } else if (typeof req.query.createdById === "string") {
        createdById = req.query.createdById;
    }

    let tickets = await listTickets({
        status: status && Object.values(TicketStatus).includes(status) ? status : undefined,
        type: type && Object.values(TicketType).includes(type) ? type : undefined,
        queue,
        query: searchQuery,
        createdById,
        limit: 50,
    });

    if (isStaff) {
        tickets = tickets.filter((ticket) =>
            canAccessStaffTicket(ticket, access, isSuperuser)
        );
    }

    return res.json({ success: true, tickets });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { title, description, type, subjectId, attachments, assignedQueue } =
        req.body ?? {};
    const access = await resolveStaffAccessSnapshot(session.user.id);
    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const isStaff = hasTicketStaffAccess(access, isSuperuser);

    const sanitizedTitle =
        typeof title === "string" ? sanitizeUserText(title) : "";
    const sanitizedDescription =
        typeof description === "string" ? sanitizeUserText(description) : "";

    if (!sanitizedTitle || !sanitizedDescription || !type) {
        return res.status(400).json({
            success: false,
            error: "Missing required fields: title, description, type.",
        });
    }

    if (!Object.values(TicketType).includes(type)) {
        return res.status(400).json({ success: false, error: "Invalid ticket type." });
    }

    if (isStaff && typeof assignedQueue === "string" && assignedQueue.trim()) {
        const canRouteQueue = canAccessStaffTicket(
            { type, assignedQueue },
            access,
            isSuperuser
        );
        if (!canRouteQueue) {
            return res.status(403).json({
                success: false,
                error: "You cannot route tickets to that queue.",
            });
        }
    }

    const ticket = await createTicket({
        type,
        title: sanitizedTitle,
        description: sanitizedDescription,
        createdById: session.user.id,
        subjectId:
            isStaff && typeof subjectId === "string" ? subjectId : undefined,
        attachments: parseAttachments(attachments),
        assignedQueue:
            isStaff && typeof assignedQueue === "string"
                ? assignedQueue
                : undefined,
    });

    void recordEngagementEvent({
        source: "WEBSITE",
        targetKey: "tickets",
        triggerKey: "created",
        userId: session.user.id,
        metadata: {
            ticketId: ticket.id,
            type,
        },
    }).catch((error) => {
        console.error("Failed to record ticket engagement event:", error);
    });

    return res.json({ success: true, ticket });
}
