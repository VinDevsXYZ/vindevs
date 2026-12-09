// View model for /tickets/:id — one support ticket.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// THE ACCESS RULE IS NOT THE SAME FOR EVERY TICKET. An asset dispute has two
// sides, so both the buyer (createdBy) and the seller (subject) can read it; a
// normal ticket belongs to whoever opened it. Staff read everything. Getting
// this wrong in either direction is serious: too narrow and a seller cannot
// see the dispute filed against them, too wide and anyone can read a stranger's
// support thread by id.
//
// `turnLocked` is the asset-dispute turn system, and it is a disclosure rule
// as much as a UI one: when it is someone else's turn, a participant may read
// but not reply. Staff are never turn-locked — a dispute that stalls because
// neither side will take their turn is exactly when staff have to speak.
//
// `authorProfiles` is a plain object, NOT a Map, because this model is
// serialized to JSON. A Map would arrive as `{}` and every comment would fall
// back to showing a raw Discord id instead of a name.

import { TicketStatus } from "@/../generated/prisma";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { fetchDiscordUser } from "@/services/secondProfileService";
import { getTicketById } from "@/services/TicketService";
import type { ViewLoader, ViewResult } from "../_types";

type Ticket = NonNullable<Awaited<ReturnType<typeof getTicketById>>>;

export type TicketAuthorProfile = {
    displayName: string;
    avatarUrl: string;
};

export type TicketDetailViewData = {
    ticket: Ticket;
    /** discordId -> display name and avatar; null when the lookup failed. */
    authorProfiles: Record<string, TicketAuthorProfile | null>;
    isStaff: boolean;
    isOwner: boolean;
    isSubject: boolean;
    isAssetDispute: boolean;
    /** Whose move it is in an asset dispute, if anyone's. */
    turnOwnerId: string | null;
    isTurnOwner: boolean;
    /** A participant who may read but not reply right now. Never true for staff. */
    turnLocked: boolean;
    statuses: TicketStatus[];
};

export const load: ViewLoader<TicketDetailViewData> = async (
    ctx,
): Promise<ViewResult<TicketDetailViewData>> => {
    const ticketId = String(ctx.params.id ?? "");

    if (!ctx.session) {
        return {
            kind: "redirect",
            location: `/login/start?next=/tickets/${encodeURIComponent(ticketId)}`,
        };
    }
    const session = ctx.session;

    // This page builds a cut-down session user rather than the full payload,
    // so its account menu has never listed the viewer's organizations, and
    // showStaffNav is unconditional. Reproduced exactly; widening it would
    // change what the menu shows. The rebuild should use the full payload.
    const shell = {
        navActive: "/tickets",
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
        showStaffNav: true,
    };

    const ticket = await getTicketById(ticketId);
    if (!ticket) {
        return {
            kind: "error",
            status: 404,
            code: "ticket_not_found",
            message: "We could not find that ticket.",
            shell: { ...shell, title: "Ticket not found" },
        };
    }

    const isStaff =
        canManageVinDevsStaff(session.user.id) ||
        Boolean(session.staffGuilds?.length);
    const isOwner = ticket.createdById === session.user.id;
    const isSubject = ticket.subjectId === session.user.id;
    const isAssetDispute = ticket.assignedQueue === "asset-dispute";
    const isParticipant = isOwner || isSubject;

    if (!isStaff && (isAssetDispute ? !isParticipant : !isOwner)) {
        return {
            kind: "error",
            status: 403,
            code: "ticket_forbidden",
            message: "You do not have access to this ticket.",
            shell: { ...shell, title: "Access denied" },
        };
    }

    const turnOwnerId =
        (ticket as { turnOwnerId?: string | null }).turnOwnerId ?? null;
    const isTurnOwner = Boolean(turnOwnerId && turnOwnerId === session.user.id);

    const uniqueAuthorIds = Array.from(
        new Set(
            (ticket.comments ?? [])
                .map((comment) => comment.author?.discordId ?? comment.authorId)
                .filter((value): value is string => Boolean(value)),
        ),
    );
    const authorProfiles: Record<string, TicketAuthorProfile | null> = {};
    await Promise.all(
        uniqueAuthorIds.map(async (authorId) => {
            try {
                const user = await fetchDiscordUser(authorId);
                if (!user) {
                    authorProfiles[authorId] = null;
                    return;
                }
                authorProfiles[authorId] = {
                    displayName:
                        (user as { globalName?: string | null }).globalName ||
                        user.username,
                    avatarUrl: user.displayAvatarURL({ size: 64 }),
                };
            } catch {
                // A profile we cannot fetch is recorded as null, not omitted:
                // the surface then shows the id rather than a blank byline.
                authorProfiles[authorId] = null;
            }
        }),
    );

    return {
        kind: "view",
        envelope: {
            shell: { ...shell, title: `Ticket ${ticket.id}` },
            data: {
                ticket,
                authorProfiles,
                isStaff,
                isOwner,
                isSubject,
                isAssetDispute,
                turnOwnerId,
                isTurnOwner,
                turnLocked:
                    isAssetDispute &&
                    !isStaff &&
                    Boolean(turnOwnerId) &&
                    !isTurnOwner,
                statuses: Object.values(TicketStatus),
            },
        },
    };
};

export default load;
