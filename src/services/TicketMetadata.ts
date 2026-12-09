import { TicketStatus, TicketType } from "@/../generated/prisma";

export const TICKET_TYPE_LABELS: Record<TicketType, string> = {
    FRAUD: "Fraud",
    USER_REPORT: "User Report",
    APPEAL: "Appeal",
    ADMISSIONS: "Admissions",
    MARKETPLACE: "Marketplace",
    SUPPORT: "Support",
};

export const TICKET_TYPE_ORDER: TicketType[] = [
    TicketType.FRAUD,
    TicketType.USER_REPORT,
    TicketType.APPEAL,
    TicketType.ADMISSIONS,
    TicketType.MARKETPLACE,
    TicketType.SUPPORT,
];

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
    OPEN: "Open",
    IN_REVIEW: "In Review",
    CLOSED: "Closed",
};

export const TICKET_STATUS_ORDER: TicketStatus[] = [
    TicketStatus.OPEN,
    TicketStatus.IN_REVIEW,
    TicketStatus.CLOSED,
];

export const formatTicketStatus = (status: TicketStatus) =>
    TICKET_STATUS_LABELS[status] ?? "Open";

export const formatTicketType = (type: TicketType) =>
    TICKET_TYPE_LABELS[type] ?? "Ticket";
