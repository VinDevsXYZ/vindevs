// View model for /tickets — the visitor's own support tickets.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// Scoped to `createdById` deliberately. This is the member-facing list, not the
// staff queue: /staff/tickets is where every ticket is read, and widening this
// query would turn a personal page into one.
//
// The counts are seeded with all three statuses at zero so an empty tab still
// reads "0 closed" rather than disappearing — a missing tab looks like a bug,
// an empty one looks like an answer.

import { listTickets } from "@/services/TicketService";
import { TicketStatus } from "@/../generated/prisma";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { queryString } from "../_context";
import type { ViewLoader, ViewResult } from "../_types";

export type TicketsViewData = {
    tickets: Awaited<ReturnType<typeof listTickets>>;
    counts: Record<string, number>;
    /** The search this list was filtered by, echoed back into the field. */
    query: string;
    /** Whether to offer the link across to the staff queue. */
    isStaff: boolean;
};

export const load: ViewLoader<TicketsViewData> = async (
    ctx,
): Promise<ViewResult<TicketsViewData>> => {
    if (!ctx.session) {
        return { kind: "redirect", location: "/login/start?next=/tickets" };
    }
    const session = ctx.session;

    const query = (queryString(ctx, "q") ?? "").trim();
    const tickets = await listTickets({
        createdById: session.user.id,
        query: query || undefined,
        limit: 50,
    });

    const counts = tickets.reduce(
        (acc, ticket) => {
            acc[ticket.status] = (acc[ticket.status] || 0) + 1;
            return acc;
        },
        {
            [TicketStatus.OPEN]: 0,
            [TicketStatus.IN_REVIEW]: 0,
            [TicketStatus.CLOSED]: 0,
        } as Record<string, number>,
    );

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Support",
                navActive: "/tickets",
                // The page built its own cut-down session user rather than
                // using buildSessionUser, so the account menu here has never
                // listed the viewer's organizations. Reproduced exactly:
                // widening it would change what the menu shows. The rebuild
                // should use the full payload like every other page.
                sessionUser: ctx.sessionUser
                    ? {
                          id: ctx.sessionUser.id,
                          username: ctx.sessionUser.username,
                          discriminator: ctx.sessionUser.discriminator,
                          avatarUrl: ctx.sessionUser.avatarUrl,
                          staffGuilds: ctx.sessionUser.staffGuilds,
                          staffAccess: ctx.sessionUser.staffAccess ?? null,
                      }
                    : undefined,
                // Also unconditional on the page, for anyone signed in.
                showStaffNav: true,
            },
            data: {
                tickets,
                counts,
                query,
                isStaff:
                    canManageVinDevsStaff(session.user.id) ||
                    Boolean(session.staffGuilds?.length),
            },
        },
    };
};

export default load;
