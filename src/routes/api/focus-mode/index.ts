import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { getPremiumState } from "@/services/PremiumService";
import { getMarketplaceDashboardData } from "@/services/MarketplaceService/userData";

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            authenticated: false,
            premiumActive: false,
            error: "Sign in to open Focus Mode.",
        });
    }

    const premiumState = await getPremiumState(session.user.id).catch(() => ({
        active: false,
        expiresAt: null,
        tier: "free",
    }));

    if (!premiumState?.active) {
        return res.status(403).json({
            success: false,
            authenticated: true,
            premiumActive: false,
            error: "Premium subscription required for Focus Mode.",
            upgradeHref: "/premium",
        });
    }

    try {
        const dashboard = await getMarketplaceDashboardData(session.user.id);
        return res.json({
            success: true,
            authenticated: true,
            premiumActive: true,
            workspace: {
                actions: {
                    createPostHref: "/marketplace/create",
                    editPostsHref: "/profile#marketplace-post-studio",
                    bookmarksHref: "/bookmark",
                },
                bookmarks: dashboard.bookmarks.map((bookmark) => ({
                    id: bookmark.id,
                    postId: bookmark.postId,
                    title: bookmark.title ?? "Saved listing",
                    status: bookmark.status,
                    category: bookmark.category,
                    role: bookmark.role,
                    href: `/marketplace?post=${encodeURIComponent(bookmark.postId)}`,
                    messageUrl: bookmark.messageUrl,
                    createdAt: bookmark.createdAt,
                })),
                posts: dashboard.posts.map((post) => ({
                    id: post.id,
                    title: post.title ?? "Untitled listing",
                    status: post.status,
                    category: post.category,
                    role: post.role,
                    href: `/marketplace?post=${encodeURIComponent(post.id)}`,
                    messageUrl: post.messageUrl,
                })),
            },
        });
    } catch (error: any) {
        console.error("Failed to load focus mode workspace:", error);
        return res.status(500).json({
            success: false,
            authenticated: true,
            premiumActive: true,
            error: error?.message ?? "Unable to load Focus Mode workspace.",
        });
    }
}
