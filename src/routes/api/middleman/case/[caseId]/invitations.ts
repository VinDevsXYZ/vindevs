import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import { dealActionBlockReason } from "@/services/MiddlemanService/dealFlow";
import {
    createMiddlemanInvite,
    listMiddlemanInvites,
    serializeMiddlemanInvite,
} from "@/services/MiddlemanService/invitations";
import { sendUserDirectMessage, buildStandardDmEmbed } from "@/services/MessagingService";
import { encodeMiddlemanMessageContent } from "@/services/MiddlemanService/messagePayload";
import { Prisma } from "@/utils/prisma";
import Configuration from "@/Configuration";

const cleanId = (value: unknown) =>
    typeof value === "string" ? value.trim().replace(/[^0-9]/g, "").slice(0, 24) : "";

const parseTtl = (value: unknown) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(1, Math.min(336, Math.trunc(n))) : 48;
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) return res.status(401).json({ success: false, error: "Authentication required." });
    const caseId = typeof req.params.caseId === "string" ? req.params.caseId.trim() : "";
    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({ success: false, error: access.error });
    }
    const invites = await listMiddlemanInvites(caseId);
    return res.json({ success: true, invites: invites.map(serializeMiddlemanInvite) });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) return res.status(401).json({ success: false, error: "Authentication required." });
    const caseId = typeof req.params.caseId === "string" ? req.params.caseId.trim() : "";
    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({ success: false, error: access.error });
    }
    {
        const dealBlockReason = dealActionBlockReason(access.caseRecord, "invitations");
        if (dealBlockReason && !access.roles.isSuperuser) {
            return res.status(409).json({ success: false, error: dealBlockReason });
        }
    }
    if (!access.roles.isParticipant && !access.roles.isAdmin) {
        return res.status(403).json({
            success: false,
            error: "Only deal participants can invite someone to this conversation.",
        });
    }

    const mode = req.body?.mode === "dm" ? "dm" : "link";
    const inviteeId = cleanId(req.body?.inviteeId);
    if (mode === "dm" && !inviteeId) {
        return res.status(400).json({ success: false, error: "Discord user ID is required for direct invites." });
    }

    const invite = await createMiddlemanInvite({
        caseId,
        createdById: session.user.id,
        inviteeId: inviteeId || null,
        mode,
        ttlHours: parseTtl(req.body?.ttlHours),
    });
    const inviteUrl = `${Configuration.webApp.baseUrl.replace(/\/+$/, "")}/join/case/${invite.token}`;

    if (mode === "dm" && inviteeId) {
        await sendUserDirectMessage({
            userId: inviteeId,
            embed: buildStandardDmEmbed({
                title: "Consent requested for a VinDevs deal room",
                lines: [
                    `<@${session.user.id}> invited you to join a protected deal conversation.`,
                    "Open the link below to consent before joining the group conversation.",
                    inviteUrl,
                ],
                footer: [`Case ID: ${caseId}`, "Invite expires automatically"],
            }),
        }).catch(() => false);
    }

    const role = access.roles.isDeveloper
        ? "DEVELOPER"
        : access.roles.isClient
          ? "CLIENT"
          : "MIDDLEMAN";
    await Prisma.middlemanMessage.create({
        data: {
            caseId,
            authorId: session.user.id,
            authorRole: role,
            content: encodeMiddlemanMessageContent({
                source: "WEB",
                text:
                    mode === "dm" && inviteeId
                        ? `Direct invite sent to <@${inviteeId}>. Consent link expires ${new Date(invite.expiresAt).toLocaleString("en-US")}.`
                        : `Invite link created. It expires ${new Date(invite.expiresAt).toLocaleString("en-US")}.`,
            }),
        },
    });

    return res.json({
        success: true,
        invite: serializeMiddlemanInvite(invite),
        inviteUrl,
        dmSent: mode === "dm",
    });
}
