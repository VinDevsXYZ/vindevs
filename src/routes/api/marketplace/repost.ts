import type { Request, Response } from "express";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { Prisma } from "@utils/prisma";
import { repostMarketplacePost } from "@/services/MarketplaceService/functions/PostManager";
import { hasAcceptedMarketplaceTerms } from "@/services/MarketplaceService/userData";
import { fetchUserProfile } from "@/services/secondProfileService";
import { shouldBypassRobloxVerification } from "@/services/AuthService/localTestProfiles";
import { resolveSubmissionMute } from "@/services/SubmissionMuteService";
import { isHiddenGuildScopedRecord } from "@/services/GuildVisibilityService";

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const postId =
        typeof req.body?.postId === "string" ? req.body.postId.trim() : "";
    if (!postId) {
        return res.status(400).json({ success: false, error: "Missing post id." });
    }

    const sourcePost = await Prisma.marketplacePost.findUnique({
        where: { post_id: postId },
    });
    if (
        !sourcePost ||
        sourcePost.author_id !== session.user.id ||
        isHiddenGuildScopedRecord(sourcePost)
    ) {
        return res.status(404).json({ success: false, error: "Marketplace post not found." });
    }

    const profile = await fetchUserProfile(session.user.id);
    if (!profile?.robloxId && !shouldBypassRobloxVerification(session)) {
        return res.status(403).json({
            success: false,
            error: "Verify your Roblox account before reposting marketplace listings.",
        });
    }
    const muteStatus = resolveSubmissionMute(profile as any, "marketplace");
    if (muteStatus.active) {
        return res.status(403).json({
            success: false,
            error: `Marketplace reposting is muted until ${
                muteStatus.until?.toLocaleString() ?? "further notice"
            }. ${muteStatus.reason ? `Reason: ${muteStatus.reason}` : ""}`.trim(),
        });
    }

    const acceptedTerms = await hasAcceptedMarketplaceTerms(session.user.id);
    if (!acceptedTerms) {
        return res.status(403).json({
            success: false,
            error: "Accept the VinDevs marketplace terms before reposting listings.",
        });
    }

    if (!["Approved", "Expired"].includes(sourcePost.post_status)) {
        return res.status(400).json({
            success: false,
            error: "Only approved or expired posts can be reposted without review.",
        });
    }

    if (!sourcePost.post_category || !sourcePost.post_role) {
        return res.status(400).json({
            success: false,
            error: "This post is missing required category or role data. Please edit the draft instead.",
        });
    }

    try {
        const repost = await repostMarketplacePost({
            sourcePostId: postId,
            userId: session.user.id,
        });
        return res.json({ success: true, ...repost });
    } catch (error) {
        return res.status(400).json({
            success: false,
            error: error instanceof Error ? error.message : "Repost failed.",
        });
    }
}
