import { TicketStatus, TicketType } from "@/../generated/prisma";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";
import {
    canAccessStaffTicket,
    hasBroadTicketStaffAccess,
    hasScamInvestigationAccess,
    hasTicketStaffAccess,
    isScamInvestigationTicket,
    SCAM_INVESTIGATION_QUEUE_OPTIONS,
} from "@/services/TicketAccessService";
import {
    TICKET_STATUS_LABELS,
    TICKET_STATUS_ORDER,
    TICKET_TYPE_LABELS,
    TICKET_TYPE_ORDER,
} from "@/services/TicketMetadata";
import { listTickets } from "@/services/TicketService";
import { sanitizeUserText } from "@/utils/textFilter";
import type { ViewLoader } from "../../_types";

export type StaffTicketsData =
    | { state: "sign_in" }
    | { state: "forbidden" }
    | {
          state: "ready";
          statusFilter: TicketStatus | undefined;
          typeFilter: TicketType | undefined;
          queueQuery: string;
          searchQuery: string;
          statusOptions: Array<{ value: TicketStatus; label: string }>;
          typeOptions: Array<{ value: TicketType; label: string }>;
          scamQueues: readonly string[];
          counts: Record<TicketStatus, number>;
          scamTicketCount: number;
          isScamFocused: boolean;
          tickets: Array<{
              id: string;
              title: string;
              statusLabel: string;
              typeLabel: string;
              queue: string | null;
              requesterId: string;
              assigneeId: string | null;
              updatedAt: Date;
          }>;
      };

export const load: ViewLoader<StaffTicketsData> = async (ctx) => {
    const shell = {
        title: "Ticket management",
        navActive: "/staff/tickets",
        sessionUser: ctx.sessionUser,
        showStaffNav: true,
    };
    if (!ctx.session) {
        return {
            kind: "view",
            status: 401,
            envelope: { shell, data: { state: "sign_in" } },
        };
    }

    const isSuperuser = canManageVinDevsStaff(ctx.session.user.id);
    const access = await resolveStaffAccessSnapshot(ctx.session.user.id);
    if (!hasTicketStaffAccess(access, isSuperuser)) {
        return {
            kind: "view",
            status: 403,
            envelope: { shell, data: { state: "forbidden" } },
        };
    }

    const statusQuery = ctx.query.status as TicketStatus | undefined;
    const typeQuery = ctx.query.type as TicketType | undefined;
    const statusFilter =
        statusQuery && Object.values(TicketStatus).includes(statusQuery)
            ? statusQuery
            : undefined;
    const typeFilter =
        typeQuery && Object.values(TicketType).includes(typeQuery)
            ? typeQuery
            : undefined;
    const queueQuery =
        typeof ctx.query.queue === "string" ? ctx.query.queue : "";
    const searchQuery =
        typeof ctx.query.q === "string" ? ctx.query.q.trim() : "";

    const results = await listTickets({
        status: statusFilter,
        type: typeFilter,
        queue: queueQuery || undefined,
        query: searchQuery || undefined,
        limit: null,
    });
    const tickets = results.filter((ticket) =>
        canAccessStaffTicket(ticket, access, isSuperuser),
    );
    const counts = tickets.reduce(
        (acc, ticket) => {
            acc[ticket.status] = (acc[ticket.status] || 0) + 1;
            return acc;
        },
        {
            [TicketStatus.OPEN]: 0,
            [TicketStatus.IN_REVIEW]: 0,
            [TicketStatus.CLOSED]: 0,
        },
    );

    return {
        kind: "view",
        envelope: {
            shell,
            data: {
                state: "ready",
                statusFilter,
                typeFilter,
                queueQuery,
                searchQuery,
                statusOptions: TICKET_STATUS_ORDER.map((value) => ({
                    value,
                    label: TICKET_STATUS_LABELS[value],
                })),
                typeOptions: TICKET_TYPE_ORDER.map((value) => ({
                    value,
                    label: TICKET_TYPE_LABELS[value],
                })),
                scamQueues: SCAM_INVESTIGATION_QUEUE_OPTIONS,
                counts,
                scamTicketCount: tickets.filter(isScamInvestigationTicket)
                    .length,
                isScamFocused:
                    hasScamInvestigationAccess(access, isSuperuser) &&
                    !hasBroadTicketStaffAccess(access, isSuperuser),
                tickets: tickets.map((ticket) => ({
                    id: ticket.id,
                    title: sanitizeUserText(ticket.title),
                    statusLabel: TICKET_STATUS_LABELS[ticket.status] ?? "Open",
                    typeLabel: TICKET_TYPE_LABELS[ticket.type] ?? "Ticket",
                    queue: ticket.assignedQueue,
                    requesterId:
                        ticket.createdBy?.discordId ?? ticket.createdById,
                    assigneeId:
                        ticket.assignments?.[0]?.assignee?.discordId ??
                        ticket.assignments?.[0]?.assigneeId ??
                        null,
                    updatedAt: ticket.updatedAt,
                })),
            },
        },
    };
};
