import { Prisma } from "@/utils/prisma";
import { TicketStatus, TicketType } from "@/../generated/prisma";

export const createTicket = async ({
    type,
    title,
    description,
    createdById,
    subjectId,
    attachments,
    assignedQueue,
    turnOwnerId,
}: {
    type: TicketType;
    title: string;
    description: string;
    createdById: string;
    subjectId?: string | null;
    attachments?: string[];
    assignedQueue?: string | null;
    turnOwnerId?: string | null;
}) => {
    return Prisma.ticket.create({
        data: {
            type,
            title,
            description,
            createdById,
            subjectId: subjectId ?? null,
            attachments: attachments ?? [],
            assignedQueue: assignedQueue ?? null,
            turnOwnerId: turnOwnerId ?? null,
            turnUpdatedAt: turnOwnerId ? new Date() : null,
        },
    });
};

export const listTickets = async ({
    status,
    type,
    queue,
    createdById,
    query,
    limit = 25,
}: {
    status?: TicketStatus;
    type?: TicketType;
    queue?: string;
    createdById?: string;
    query?: string;
    limit?: number | null;
}) => {
    const normalizedQuery =
        typeof query === "string" ? query.trim() : "";
    const queryFilter = normalizedQuery
        ? {
              OR: [
                  {
                      id: {
                          contains: normalizedQuery,
                          mode: "insensitive" as const,
                      },
                  },
                  {
                      title: {
                          contains: normalizedQuery,
                          mode: "insensitive" as const,
                      },
                  },
                  {
                      description: {
                          contains: normalizedQuery,
                          mode: "insensitive" as const,
                      },
                  },
                  {
                      assignedQueue: {
                          contains: normalizedQuery,
                          mode: "insensitive" as const,
                      },
                  },
                  {
                      createdById: {
                          contains: normalizedQuery,
                          mode: "insensitive" as const,
                      },
                  },
                  {
                      subjectId: {
                          contains: normalizedQuery,
                          mode: "insensitive" as const,
                      },
                  },
              ],
          }
        : {};
    return Prisma.ticket.findMany({
        where: {
            status: status ?? undefined,
            type: type ?? undefined,
            assignedQueue: queue ?? undefined,
            createdById: createdById ?? undefined,
            ...queryFilter,
        },
        orderBy: { updatedAt: "desc" },
        take: limit === null ? undefined : limit,
        include: {
            comments: {
                orderBy: { createdAt: "asc" },
                include: { author: true },
            },
            createdBy: true,
            subject: true,
            assignments: {
                orderBy: { createdAt: "desc" },
                include: { assignee: true },
                take: 1,
            },
        },
    });
};

export const getTicketById = async (ticketId: string) => {
    return Prisma.ticket.findUnique({
        where: { id: ticketId },
        include: {
            comments: {
                orderBy: { createdAt: "asc" },
                include: { author: true },
            },
            messages: {
                orderBy: { sentAt: "asc" },
            },
            createdBy: true,
            subject: true,
            closedBy: true,
            managementSignature: true,
            assignments: {
                orderBy: { createdAt: "desc" },
                include: { assignee: true },
            },
        },
    });
};

export const addTicketComment = async ({
    ticketId,
    authorId,
    body,
    attachments,
}: {
    ticketId: string;
    authorId: string;
    body: string;
    attachments?: string[];
}) => {
    return Prisma.ticketComment.create({
        data: {
            ticketId,
            authorId,
            body,
            attachments: attachments ?? [],
        },
    });
};

export const closeTicket = async ({
    ticketId,
    closedById,
    managementSignatureId,
}: {
    ticketId: string;
    closedById: string;
    managementSignatureId?: string | null;
}) => {
    return Prisma.ticket.update({
        where: { id: ticketId },
        data: {
            status: TicketStatus.CLOSED,
            closedById,
            managementSignatureId: managementSignatureId ?? null,
        },
    });
};

export const updateTicketStatus = async ({
    ticketId,
    status,
}: {
    ticketId: string;
    status: TicketStatus;
}) => {
    return Prisma.ticket.update({
        where: { id: ticketId },
        data: {
            status,
            closedById: status === TicketStatus.CLOSED ? undefined : null,
            managementSignatureId: status === TicketStatus.CLOSED ? undefined : null,
        },
    });
};

export const updateTicketDetails = async ({
    ticketId,
    title,
    description,
    type,
    subjectId,
    assignedQueue,
}: {
    ticketId: string;
    title?: string;
    description?: string;
    type?: TicketType;
    subjectId?: string | null;
    assignedQueue?: string | null;
}) => {
    return Prisma.ticket.update({
        where: { id: ticketId },
        data: {
            title: title ?? undefined,
            description: description ?? undefined,
            type: type ?? undefined,
            subjectId: subjectId === null ? null : subjectId ?? undefined,
            assignedQueue: assignedQueue === null ? null : assignedQueue ?? undefined,
        },
    });
};

export const assignTicket = async ({
    ticketId,
    assigneeId,
    role,
}: {
    ticketId: string;
    assigneeId: string;
    role?: string | null;
}) => {
    return Prisma.ticketAssignment.create({
        data: {
            ticketId,
            assigneeId,
            role: role ?? null,
        },
    });
};
