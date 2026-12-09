import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import { dealActionBlockReason } from "@/services/MiddlemanService/dealFlow";
import { toggleReaction } from "@/services/MiddlemanService/reactions";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const caseId = req.params.caseId;
    if (!caseId) {
        return res.status(400).json({ success: false, error: "Missing caseId." });
    }
    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({ success: false, error: access.error });
    }
    {
        const dealBlockReason = dealActionBlockReason(access.caseRecord, "chat");
        if (dealBlockReason && !access.roles.isSuperuser) {
            return res.status(409).json({ success: false, error: dealBlockReason });
        }
    }

    const { messageId, emoji } = req.body ?? {};
    const targetMessageId = typeof messageId === "string" ? messageId.trim() : "";
    const targetEmoji = typeof emoji === "string" ? emoji.trim() : "";
    if (!targetMessageId || !targetEmoji) {
        return res
            .status(400)
            .json({ success: false, error: "A message and emoji are required." });
    }

    // Ensure the message belongs to this case before reacting.
    const message = await Prisma.middlemanMessage.findFirst({
        where: { id: targetMessageId, caseId },
        select: { id: true },
    });
    if (!message) {
        return res
            .status(404)
            .json({ success: false, error: "Message not found in this case." });
    }

    const result = await toggleReaction({
        caseId,
        messageId: targetMessageId,
        userId: session.user.id,
        emoji: targetEmoji,
    });
    if (!result) {
        return res.status(400).json({ success: false, error: "Invalid reaction." });
    }

    return res.json({
        success: true,
        messageId: targetMessageId,
        active: result.active,
        reactions: result.reactions,
    });
}
