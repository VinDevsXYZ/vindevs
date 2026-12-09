import { TicketType } from "@/../generated/prisma";
import {
    hasAnyDepartmentOf,
    hasDepartment,
    type StaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import type { StaffDepartmentKey } from "@/services/StaffService/definitions";

type TicketAccessShape = {
    type?: TicketType | null;
    assignedQueue?: string | null;
};

export const TICKET_STAFF_DEPARTMENTS = [
    "moderation",
    "administration",
    "community_representatives",
    "scam_investigation",
] as const;

export const BROAD_TICKET_STAFF_DEPARTMENTS = [
    "moderation",
    "administration",
    "community_representatives",
] as const;

export const SCAM_INVESTIGATION_QUEUE_OPTIONS = [
    "fraud",
    "scam-investigation",
    "scamlog",
    "asset-dispute",
    "asset-listing-report",
    "portfolio-report",
    "marketplace-report",
] as const;

const SCAM_QUEUE_KEYWORDS = [
    "scam",
    "fraud",
    "dispute",
    "report",
    "chargeback",
    "refund",
] as const;

const MARKETPLACE_QUEUE_KEYWORDS = [
    "asset",
    "marketplace",
    "listing",
    "purchase",
    "dispute",
] as const;

export const normalizeTicketQueue = (queue: string | null | undefined) =>
    String(queue ?? "")
        .trim()
        .toLowerCase()
        .replace(/[_\s]+/g, "-");

export const isScamInvestigationTicket = (ticket: TicketAccessShape) => {
    if (ticket.type === TicketType.FRAUD) return true;

    const queue = normalizeTicketQueue(ticket.assignedQueue);
    if (!queue) return ticket.type === TicketType.USER_REPORT;

    return SCAM_QUEUE_KEYWORDS.some((keyword) => queue.includes(keyword));
};

export const isMarketplaceTicket = (ticket: TicketAccessShape) => {
    const queue = normalizeTicketQueue(ticket.assignedQueue);
    if (!queue) return ticket.type === TicketType.MARKETPLACE;

    return (
        ticket.type === TicketType.MARKETPLACE ||
        MARKETPLACE_QUEUE_KEYWORDS.some((keyword) => queue.includes(keyword))
    );
};

export const hasTicketStaffAccess = (
    access: StaffAccessSnapshot | null | undefined,
    isSuperuser: boolean
) =>
    isSuperuser ||
    Boolean(
        access &&
            hasAnyDepartmentOf(
                access,
                [...TICKET_STAFF_DEPARTMENTS] as StaffDepartmentKey[]
            )
    );

export const hasBroadTicketStaffAccess = (
    access: StaffAccessSnapshot | null | undefined,
    isSuperuser: boolean
) =>
    isSuperuser ||
    Boolean(
        access &&
            hasAnyDepartmentOf(
                access,
                [...BROAD_TICKET_STAFF_DEPARTMENTS] as StaffDepartmentKey[]
            )
    );

export const hasScamInvestigationAccess = (
    access: StaffAccessSnapshot | null | undefined,
    isSuperuser: boolean
) => isSuperuser || Boolean(access && hasDepartment(access, "scam_investigation"));

export const hasMarketplaceTicketAccess = (
    access: StaffAccessSnapshot | null | undefined,
    isSuperuser: boolean
) => isSuperuser || Boolean(access && hasDepartment(access, "marketplace"));

export const canAccessStaffTicket = (
    ticket: TicketAccessShape,
    access: StaffAccessSnapshot | null | undefined,
    isSuperuser: boolean
) => {
    if (hasBroadTicketStaffAccess(access, isSuperuser)) {
        if (normalizeTicketQueue(ticket.assignedQueue) === "asset-dispute") {
            return (
                hasMarketplaceTicketAccess(access, isSuperuser) ||
                hasScamInvestigationAccess(access, isSuperuser)
            );
        }
        return true;
    }

    if (hasScamInvestigationAccess(access, isSuperuser)) {
        return isScamInvestigationTicket(ticket);
    }

    if (hasMarketplaceTicketAccess(access, isSuperuser)) {
        return isMarketplaceTicket(ticket);
    }

    return false;
};
