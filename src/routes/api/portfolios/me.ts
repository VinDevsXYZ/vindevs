import type { Request, Response } from "express";
import { Prisma } from "@utils/prisma";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import { resolveMarketplaceStatus } from "@/services/MarketplaceStatusService";

const inferShareUrl = (req: Request, slug: string) => {
    const origin =
        `${req.headers["x-forwarded-proto"] ?? req.protocol}://${req.headers["x-forwarded-host"] ?? req.get("host") ?? "localhost"}`;
    return `${origin}/portfolios/${slug}`;
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    // The creator also owns their organizations' portfolios, so the newest row
    // for this user is not necessarily the personal one. Rows written before
    // Portfolio.orgId existed carry no orgId key, which an `orgId: null`
    // filter would not match, so personal ownership is resolved in memory.
    const owned = await Prisma.portfolio.findMany({
        where: { discordId: session.user.id },
        orderBy: { updatedAt: "desc" },
        include: {
            media: { orderBy: { order: "asc" } },
            links: { orderBy: { order: "asc" } },
        },
    });
    const portfolio = owned.find((row) => !row.orgId) ?? null;

    if (!portfolio) {
        return res.json({
            success: true,
            portfolio: null,
        });
    }

    const shareUrl = inferShareUrl(req, portfolio.slug);
    const privatePreviewUrl = `${shareUrl}?preview=${portfolio.shareCode}`;

    const resolvePreviewUrl = (url: string) =>
        typeof url === "string" && url.startsWith("/api/media/")
            ? signMediaPath(url)
            : url;
    const customLayout = (portfolio as any).customLayout;
    const previewCustomLayout =
        customLayout && typeof customLayout === "object"
            ? {
                  ...customLayout,
                  nodes: Array.isArray(customLayout.nodes)
                      ? customLayout.nodes.map((node: any) => ({
                            ...node,
                            previewUrl:
                                typeof node?.url === "string"
                                    ? resolvePreviewUrl(node.url)
                                    : "",
                        }))
                      : [],
              }
            : null;

    return res.json({
        success: true,
        portfolio: {
            id: portfolio.id,
            title: portfolio.title,
            bio: portfolio.bio,
            slug: portfolio.slug,
            tagline: portfolio.tagline,
            focusAreas: portfolio.focusAreas,
            availability: portfolio.availability,
            rateCard: portfolio.rateCard,
            primaryTools: portfolio.primaryTools,
            highlightVideoUrl: portfolio.highlightVideoUrl,
            thumbnailUrl: (portfolio as any).thumbnailUrl ?? null,
            contactEmail: portfolio.contactEmail,
            customDomainIntent: portfolio.customDomainIntent,
            autoAttach: portfolio.autoAttach,
            decorationId: portfolio.decorationId,
            customLayout: previewCustomLayout,
            status: portfolio.status,
            overallStatus: resolveMarketplaceStatus(portfolio.status, {
                reviewerId: portfolio.reviewerId,
            }),
            isPublic: portfolio.isPublic,
            reviewFeedback: portfolio.reviewFeedback,
            reviewedAt: portfolio.reviewedAt,
            publishedAt: portfolio.publishedAt,
            shareCode: portfolio.shareCode,
            media: portfolio.media.map((item) => ({
                id: item.id,
                type: item.mediaType,
                url: item.url,
                previewUrl: resolvePreviewUrl(item.url),
                caption: item.caption,
                order: item.order,
            })),
            links: portfolio.links.map((item) => ({
                id: item.id,
                label: item.label,
                url: item.url,
                order: item.order,
            })),
            shareUrl,
            privatePreviewUrl,
        },
    });
}
