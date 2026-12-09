// View model for /join/case/:token — accept a deal-room invitation.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// This loader WRITES twice, and both writes are what the page is for: opening
// the link IS accepting the invitation, and an accepted invitation posts a
// consent line into the deal conversation so the other participants can see
// who joined and when. There is no second step to move either to.
//
// The four outcomes travel as a status rather than as a sentence. What each one
// is called on screen is copy, and copy belongs to the surface.

import { acceptMiddlemanInvite } from "@/services/MiddlemanService/invitations";
import { encodeMiddlemanMessageContent } from "@/services/MiddlemanService/messagePayload";
import { Prisma } from "@/utils/prisma";
import type { ViewLoader, ViewResult } from "../../_types";

export type CaseInviteStatus = Awaited<
    ReturnType<typeof acceptMiddlemanInvite>
>["status"];

export type CaseInviteData = {
    status: CaseInviteStatus;
    /** The deal that was joined, when one was. */
    caseId: string | null;
};

export const load: ViewLoader<CaseInviteData> = async (
    ctx,
): Promise<ViewResult<CaseInviteData>> => {
    const token = String(ctx.params.token ?? "").trim();
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: `/login/start?redirect=${encodeURIComponent(
                ctx.originalUrl || `/join/case/${token}`,
            )}`,
        };
    }
    const session = ctx.session;

    const result = await acceptMiddlemanInvite(token, session.user.id);

    if (result.status === "accepted" && result.invite) {
        const caseRecord = await Prisma.middlemanCase.findUnique({
            where: { id: result.invite.caseId },
        });
        if (caseRecord) {
            // The role is read off the case rather than assumed: whoever is
            // neither the client nor the developer joined as dispute staff.
            await Prisma.middlemanMessage
                .create({
                    data: {
                        caseId: result.invite.caseId,
                        authorId: session.user.id,
                        authorRole:
                            session.user.id === caseRecord.developerId
                                ? "DEVELOPER"
                                : session.user.id === caseRecord.clientId
                                  ? "CLIENT"
                                  : "MIDDLEMAN",
                        content: encodeMiddlemanMessageContent({
                            source: "WEB",
                            text: `${session.user.username} consented to joining this deal conversation.`,
                        }),
                    },
                })
                // Swallowed before the port too: the consent is already
                // recorded, and failing to announce it must not undo that.
                .catch(() => null);
        }
    }

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Deal invitation",
                navActive: "/workspaces",
                sessionUser: ctx.sessionUser,
            },
            data: {
                status: result.status,
                caseId: result.invite?.caseId ?? null,
            },
        },
    };
};

export default load;
