import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    PUBLIC_KNOWLEDGE_KINDS,
    createPublicKnowledgeEntry,
    getPublicKnowledgeHub,
    normalizePublicDiscussionAttachments,
    type PublicKnowledgeKind,
} from "@/services/PublicKnowledgeService";
import { isPremiumActive } from "@/services/PremiumService";
import { Prisma } from "@utils/prisma";

export async function GET(_req: Request, res: Response) {
    const hub = await getPublicKnowledgeHub();
    return res.json({ success: true, ...hub });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Sign in to publish to Help & Community.",
        });
    }

    const kind = String(req.body?.kind ?? "").trim().toUpperCase();
    const categoryIdOrSlug = String(req.body?.categoryId ?? req.body?.category ?? "").trim();
    const title = String(req.body?.title ?? "").trim();
    const body = String(req.body?.body ?? "").trim();
    const summary = String(req.body?.summary ?? "").trim();
    const premiumProfile = await Prisma.userProfile.findUnique({
        where: { discordId: session.user.id },
        select: { premiumAccess: true, premiumTier: true, premiumExpiresAt: true },
    }).catch(() => null);
    const premiumActive = isPremiumActive(premiumProfile);

    if (!PUBLIC_KNOWLEDGE_KINDS.includes(kind as PublicKnowledgeKind)) {
        return res.status(400).json({ success: false, error: "Select Discussion, FAQ, or Guide." });
    }
    if (!categoryIdOrSlug) {
        return res.status(400).json({ success: false, error: "Select a category." });
    }
    if (title.length < 6 || title.length > 160) {
        return res.status(400).json({
            success: false,
            error: "Use a clear title between 6 and 160 characters.",
        });
    }
    if (body.length < 20 || body.length > 20_000) {
        return res.status(400).json({
            success: false,
            error: "Add at least 20 characters of useful detail.",
        });
    }

    try {
        const result = await createPublicKnowledgeEntry({
            kind: kind as PublicKnowledgeKind,
            categoryIdOrSlug,
            title,
            body,
            summary: summary || null,
            attachments: normalizePublicDiscussionAttachments(req.body?.attachments, {
                premiumActive,
            }),
            authorId: session.user.id,
            authorName: session.user.globalName ?? session.user.username,
        });
        return res.status(201).json({
            success: true,
            entry: result.entry,
            moderation: result.moderation,
            message:
                result.moderation.status === "PENDING"
                    ? `Published as #${result.entry.publicId}. Automated review is running in the background.`
                    : `Published as #${result.entry.publicId}.`,
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to publish this entry.";
        return res.status(message.includes("valid public category") ? 400 : 500).json({
            success: false,
            error: message,
        });
    }
}
