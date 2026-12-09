import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    buildPublicIdentityMap,
    redactMarketplacePostForPublic,
    resolveMarketplaceViewer,
    type PublicIdentity,
} from "@/services/AuthService/marketplaceAccess";
import { getPremiumState } from "@/services/PremiumService";
import { Prisma } from "@utils/prisma";
import { fetchMarketplacePostById } from "@/services/MarketplaceService/web";
import { notifyMarketplaceView } from "@/services/UserNotificationService";

export async function GET(req: Request, res: Response) {
    const postId =
        typeof req.query.postId === "string" ? req.query.postId.trim() : "";
    if (!postId) {
        return res.status(400).json({
            success: false,
            error: "Missing postId.",
        });
    }

    const session = resolveSessionFromRequest(req);
    // Reads are public, but `sitemap.xml` publishes every approved post id, so
    // this endpoint's input is public by design. A viewer who cannot interact
    // gets the same redacted view the listing page renders.
    const viewer = await resolveMarketplaceViewer(session);
    const premiumState = session
        ? await getPremiumState(session.user.id).catch(() => ({
              active: false,
              expiresAt: null,
              tier: "free",
          }))
        : { active: false, expiresAt: null, tier: "free" };

    const bookmarkIds =
        session && premiumState.active
            ? new Set(
                  (
                      await Prisma.marketplaceBookmark.findMany({
                          where: { userId: session.user.id },
                          select: { postId: true },
                      })
                  ).map((row) => row.postId)
              )
            : undefined;

    try {
        const post = await fetchMarketplacePostById(postId, bookmarkIds);
        if (!post) {
            return res.status(404).json({
                success: false,
                error: "Marketplace post not found.",
            });
        }
        if (session?.user.id && post.author?.id && session.user.id !== post.author.id) {
            void notifyMarketplaceView({
                sellerId: post.author.id,
                viewerId: session.user.id,
                viewerName: session.user.globalName ?? session.user.username,
                listingTitle: post.title,
                listingHref: `/marketplace?post=${encodeURIComponent(post.id)}`,
            }).catch(() => null);
        }
        if (!viewer.isPublic) {
            return res.json({
                success: true,
                post,
            });
        }
        // `fetchMarketplacePostById` hands back a cached object, so redaction
        // copies rather than mutates.
        const identities = await buildPublicIdentityMap([
            post.author?.id,
        ]).catch(() => new Map<string, PublicIdentity>());
        return res.json({
            success: true,
            post: redactMarketplacePostForPublic(post, identities),
        });
    } catch (error) {
        console.error("Failed to fetch marketplace post:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to fetch marketplace post.",
        });
    }
}
