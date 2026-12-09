import type { Request, Response } from "express";
import { Prisma } from "@utils/prisma";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { getMainServer } from "@/services/GuildService";
import { isHiddenGuildScopedRecord } from "@/services/GuildVisibilityService";
import {
    createDealOffer,
    DealFlowError,
} from "@/services/MiddlemanService/dealFlow";

const parseUsd = (value: unknown) => {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value !== "string") return null;
    const normalized = value.replace(/[$,\s]/g, "");
    if (!normalized) return null;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
};

const parseDeadline = (value: unknown): Date | null => {
    if (typeof value !== "string" || !value.trim()) return null;
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime())) return null;
    if (parsed.getTime() < Date.now() - 24 * 60 * 60 * 1000) return null;
    return parsed;
};

/**
 * The single Protected Deal offer entry point. Two modes:
 *  - listing-linked: { postId, ... }, roles derived from the post category
 *    ('hiring' posts: the applicant is the developer; everything else: the
 *    applicant is the client).
 *  - direct: { developerId, ... }, the sender hires a specific developer.
 */
export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    const actorId = session.user.id;
    const body = req.body ?? {};
    const postId = typeof body.postId === "string" ? body.postId : "";
    const directDeveloperId =
        typeof body.developerId === "string" ? body.developerId.trim() : "";
    const title = typeof body.title === "string" ? body.title : "";
    const description =
        typeof body.description === "string" ? body.description : "";
    const budgetUsd = parseUsd(body.budgetUsd);
    const deadlineAt = parseDeadline(body.deadlineAt);
    const revisionPolicy =
        typeof body.revisionPolicy === "string" ? body.revisionPolicy : null;

    try {
        let clientId = actorId;
        let developerId = directDeveloperId;
        let guildId: string | null = null;
        let linkedPostId: string | null = null;
        let linkedPostTitle: string | null = null;

        if (postId) {
            const post = await Prisma.marketplacePost.findUnique({
                where: { post_id: postId },
            });
            if (
                !post ||
                post.post_status !== "Approved" ||
                isHiddenGuildScopedRecord(post)
            ) {
                return res.status(404).json({
                    success: false,
                    error: "Listing not found or not approved.",
                });
            }
            if (post.author_id === actorId) {
                return res.status(400).json({
                    success: false,
                    error: "You cannot send an offer on your own listing.",
                });
            }
            linkedPostId = post.post_id;
            linkedPostTitle = post.post_title ?? null;
            guildId = post.sourceGuildId ?? post.guildId ?? null;
            if (post.post_category === "hiring") {
                // A client posted a job; the person responding is the developer.
                clientId = post.author_id;
                developerId = actorId;
            } else {
                clientId = actorId;
                developerId = post.author_id;
            }
        } else if (!developerId || !/^\d{17,20}$/.test(developerId)) {
            return res.status(400).json({
                success: false,
                error: "Choose a developer or listing for this offer.",
            });
        }

        if (!guildId) {
            const mainServer = await getMainServer().catch(() => null);
            guildId = mainServer?.id ?? null;
        }
        if (!guildId) {
            return res.status(500).json({
                success: false,
                error: "No server is configured for protected deals yet.",
            });
        }

        const { caseRecord, created } = await createDealOffer({
            actorId,
            clientId,
            developerId,
            guildId,
            title: title || linkedPostTitle || "Protected deal",
            description,
            budgetUsd,
            deadlineAt,
            revisionPolicy,
            linkedPostId,
            linkedPostTitle,
            source: postId ? "marketplace" : "direct",
        });

        return res.json({
            success: true,
            created,
            caseId: caseRecord.id,
            conversationUrl: `/cases/${encodeURIComponent(caseRecord.id)}`,
            message: created
                ? "Offer sent."
                : "You already have an open deal together, continuing there.",
        });
    } catch (error) {
        if (error instanceof DealFlowError) {
            return res
                .status(error.status)
                .json({ success: false, error: error.message });
        }
        console.error("Failed to create deal offer:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to send the offer. Please try again.",
        });
    }
}
