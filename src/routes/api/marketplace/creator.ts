import type { Request, Response } from "express";
import { container } from "@sapphire/framework";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { Prisma } from "@/utils/prisma";

// Discord profile card for a marketplace creator. Powers the creator popup in
// the marketplace detail modal, profile information only, never a link out to
// Discord. Falls back to the newest identity snapshot when the Discord client
// cannot resolve the user.
//
// This returns a Discord username and a CDN avatar URL that embeds the
// snowflake, so it is an INTERACTION endpoint, not a browse one: public viewers
// are redacted everywhere else and must not be able to reverse that here.
export async function GET(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const userId =
        typeof req.query.userId === "string" ? req.query.userId.trim() : "";
    if (!/^\d{15,21}$/.test(userId)) {
        return res.status(400).json({
            success: false,
            error: "A valid userId is required.",
        });
    }

    const client = container.client;
    const user = client?.isReady()
        ? ((await client.users
              .fetch(userId, { force: true })
              .catch(() => null)) ?? client.users.cache.get(userId) ?? null)
        : null;

    const snapshot = user
        ? null
        : await Prisma.userIdentitySnapshot.findFirst({
              where: { userId },
              orderBy: { capturedAt: "desc" },
          });
    if (!user && !snapshot) {
        return res.status(404).json({
            success: false,
            error: "Discord profile not found.",
        });
    }

    const [listingCount, authorPosts] = await Promise.all([
        Prisma.marketplacePost.count({
            where: { author_id: userId, post_status: "Approved" },
        }),
        Prisma.marketplacePost.findMany({
            where: { author_id: userId, post_status: "Approved" },
            select: { post_id: true },
            take: 200,
        }),
    ]);

    const postIds = authorPosts.map((post) => post.post_id);
    const ratingAggregate = postIds.length
        ? await Prisma.marketplacePostReview.aggregate({
              where: { postId: { in: postIds }, status: "PUBLISHED" },
              _avg: { score: true },
              _count: { _all: true },
          })
        : null;
    const ratingAverage = ratingAggregate?._avg.score ?? null;

    return res.json({
        success: true,
        creator: {
            id: userId,
            username: user?.username ?? snapshot?.username ?? "Unknown user",
            displayName:
                user?.globalName ??
                user?.username ??
                snapshot?.username ??
                "Unknown user",
            avatarUrl: user
                ? user.displayAvatarURL({ extension: "png", size: 256 })
                : (snapshot?.avatarUrl ?? null),
            bannerUrl: user
                ? (user.bannerURL({ extension: "png", size: 600 }) ?? null)
                : null,
            accentColor: user?.hexAccentColor ?? null,
            // Snowflakes encode the creation timestamp, so this works even
            // when only a snapshot is available.
            createdAt: new Date(
                Number((BigInt(userId) >> 22n) + 1420070400000n),
            ).toISOString(),
            listingCount,
            rating: {
                average:
                    ratingAverage === null
                        ? null
                        : Number(ratingAverage.toFixed(1)),
                count: ratingAggregate?._count._all ?? 0,
            },
        },
    });
}
