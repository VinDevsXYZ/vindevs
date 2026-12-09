import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    createPublicDiscussionMessage,
    normalizePublicDiscussionAttachments,
} from "@/services/PublicKnowledgeService";
import { isPremiumActive } from "@/services/PremiumService";
import { Prisma } from "@utils/prisma";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Sign in to join this discussion." });
    }

    const body = String(req.body?.body ?? "").trim();
    const parentId =
        typeof req.body?.parentId === "string" && req.body.parentId.trim()
            ? req.body.parentId.trim()
            : null;
    if (body.length < 2 || body.length > 8_000) {
        return res.status(400).json({
            success: false,
            error: "Messages must be between 2 and 8,000 characters.",
        });
    }
    const premiumProfile = await Prisma.userProfile.findUnique({
        where: { discordId: session.user.id },
        select: { premiumAccess: true, premiumTier: true, premiumExpiresAt: true },
    }).catch(() => null);
    const premiumActive = isPremiumActive(premiumProfile);

    try {
        const entryId =
            req.params.entryId ??
            req.params.id ??
            Object.values(req.params ?? {})[0] ??
            req.path.split("/").filter(Boolean).at(-2) ??
            "";
        const result = await createPublicDiscussionMessage({
            entryIdOrPublicId: String(entryId),
            parentId,
            body,
            attachments: normalizePublicDiscussionAttachments(req.body?.attachments, {
                premiumActive,
            }),
            authorId: session.user.id,
            authorName: session.user.globalName ?? session.user.username,
        });
        return res.status(201).json({
            success: true,
            message: result.message,
            moderation: result.moderation,
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to post message.";
        return res.status(message.includes("not found") ? 404 : 500).json({
            success: false,
            error: message,
        });
    }
}
