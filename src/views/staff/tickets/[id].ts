import { canManageVinDevsStaff } from "@/services/GuildService";
import { fetchDiscordUser } from "@/services/secondProfileService";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";
import {
    canAccessStaffTicket,
    hasTicketStaffAccess,
    isScamInvestigationTicket,
} from "@/services/TicketAccessService";
import {
    formatTicketStatus,
    formatTicketType,
    TICKET_STATUS_LABELS,
    TICKET_STATUS_ORDER,
    TICKET_TYPE_LABELS,
    TICKET_TYPE_ORDER,
} from "@/services/TicketMetadata";
import { getTicketById } from "@/services/TicketService";
import { sanitizeUserText } from "@/utils/textFilter";
import type { ViewLoader } from "../../_types";

type Ticket = NonNullable<Awaited<ReturnType<typeof getTicketById>>>;

const readAuthor = async (authorId: string) => {
    try {
        const user = await fetchDiscordUser(authorId);
        if (user) {
            return {
                displayName: user.globalName || user.username,
                avatarUrl: user.displayAvatarURL({ size: 64 }),
            };
        }
    } catch {
        // Keep showing the stored author ID if Discord is unavailable.
    }
    return null;
};

const readTicketThread = async (ticket: Ticket) => {
    const comments = ticket.comments ?? [];
    const authorIds = new Set(
        comments
            .map((comment) => comment.author?.discordId ?? comment.authorId)
            .filter((id): id is string => Boolean(id)),
    );
    const profiles = new Map(
        await Promise.all(
            [...authorIds].map(
                async (id) => [id, await readAuthor(id)] as const,
            ),
        ),
    );
    return comments.map((comment) => {
        const authorId = comment.author?.discordId ?? comment.authorId;
        const profile = authorId ? profiles.get(authorId) : null;
        return {
            authorId,
            hasDisplayName: Boolean(profile?.displayName),
            authorName: sanitizeUserText(
                profile?.displayName ?? authorId ?? "Unknown",
            ),
            avatarUrl: profile?.avatarUrl ?? null,
            createdAt: comment.createdAt,
            attachments: comment.attachments ?? [],
            body: sanitizeUserText(comment.body ?? ""),
        };
    });
};

const readTicket = async (ticket: Ticket) => ({
    id: ticket.id,
    title: sanitizeUserText(ticket.title),
    description: sanitizeUserText(ticket.description),
    status: ticket.status,
    type: ticket.type,
    statusLabel: formatTicketStatus(ticket.status),
    typeLabel: formatTicketType(ticket.type),
    statusOptions: TICKET_STATUS_ORDER.map((value) => ({
        value,
        label: TICKET_STATUS_LABELS[value],
    })),
    typeOptions: TICKET_TYPE_ORDER.map((value) => ({
        value,
        label: TICKET_TYPE_LABELS[value],
    })),
    createdById: ticket.createdById,
    subjectId: ticket.subjectId,
    requesterId: ticket.createdBy?.discordId ?? ticket.createdById,
    displayedSubjectId: ticket.subject?.discordId ?? ticket.subjectId,
    assignedQueue: ticket.assignedQueue,
    assigneeId:
        ticket.assignments?.[0]?.assignee?.discordId ??
        ticket.assignments?.[0]?.assigneeId,
    isAssetDispute: ticket.assignedQueue === "asset-dispute",
    isScamRelated: isScamInvestigationTicket(ticket),
    turn: !ticket.turnOwnerId
        ? "open"
        : ticket.turnOwnerId === ticket.createdById
          ? "buyer"
          : ticket.turnOwnerId === ticket.subjectId
            ? "seller"
            : "participant",
    attachments: ticket.attachments ?? [],
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    comments: await readTicketThread(ticket),
});

type StaffTicketData =
    | { state: "sign_in" }
    | { state: "forbidden" }
    | { state: "not_found" }
    | { state: "restricted" }
    | { state: "ready"; ticket: Awaited<ReturnType<typeof readTicket>> };

export const load: ViewLoader<StaffTicketData> = async (ctx) => {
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
    const userId = ctx.session.user.id;
    const isSuperuser = canManageVinDevsStaff(userId);
    const access = await resolveStaffAccessSnapshot(userId);
    if (!hasTicketStaffAccess(access, isSuperuser)) {
        return {
            kind: "view",
            status: 403,
            envelope: { shell, data: { state: "forbidden" } },
        };
    }

    const ticket = ctx.params.id ? await getTicketById(ctx.params.id) : null;
    if (!ticket) {
        return {
            kind: "view",
            status: 404,
            envelope: {
                shell: { ...shell, title: "Ticket not found" },
                data: { state: "not_found" },
            },
        };
    }
    if (!canAccessStaffTicket(ticket, access, isSuperuser)) {
        return {
            kind: "view",
            status: 403,
            envelope: {
                shell: { ...shell, title: "Ticket access required" },
                data: { state: "restricted" },
            },
        };
    }

    return {
        kind: "view",
        envelope: {
            shell: { ...shell, title: `Ticket ${ticket.id}` },
            data: { state: "ready", ticket: await readTicket(ticket) },
        },
    };
};
