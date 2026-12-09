import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { Prisma } from "@/utils/prisma";
import { sanitizeUserText } from "@/utils/textFilter";
import { resolveMiddlemanUserSummaries } from "@/services/MiddlemanService/messaging";

type TargetType = "post" | "asset";

const parseTargetType = (value: unknown): TargetType | null =>
    value === "post" || value === "asset" ? value : null;

const parseScore = (value: unknown) => {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return null;
    const score = Math.trunc(parsed);
    return score >= 1 && score <= 5 ? score : null;
};

const resolveTarget = async (targetType: TargetType, targetId: string) => {
    if (targetType === "post") {
        const post = await Prisma.marketplacePost.findFirst({
            where: { post_id: targetId, post_status: "Approved" },
            select: { post_id: true, author_id: true },
        });
        return post
            ? { id: post.post_id, ownerId: post.author_id }
            : null;
    }
    const listing = await Prisma.assetListing.findFirst({
        where: { id: targetId, status: "APPROVED" },
        select: { id: true, sellerId: true },
    });
    return listing ? { id: listing.id, ownerId: listing.sellerId } : null;
};

const hasRespondedToPost = async (userId: string, postId: string) => {
    const [history, signal] = await Promise.all([
        Prisma.marketplaceHistoryEntry.findFirst({
            where: {
                userId,
                postId,
                action: {
                    in: ["application_sent", "linked_case_created"],
                },
            },
            select: { id: true },
        }),
        Prisma.marketplaceSignal.findFirst({
            where: {
                postId,
                actorId: userId,
                signalType: {
                    in: ["RESPONSE", "LINKED_CASE", "DEAL_COMPLETED"],
                },
            },
            select: { id: true },
        }),
    ]);
    return Boolean(history || signal);
};

export async function GET(req: Request, res: Response) {
    const targetType = parseTargetType(req.query.targetType);
    const targetId =
        typeof req.query.targetId === "string" ? req.query.targetId.trim() : "";
    if (!targetType || !targetId) {
        return res.status(400).json({
            success: false,
            error: "Valid targetType and targetId are required.",
        });
    }

    const target = await resolveTarget(targetType, targetId);
    if (!target) {
        return res.status(404).json({ success: false, error: "Listing not found." });
    }

    const comments =
        targetType === "post"
            ? await Prisma.marketplacePostComment.findMany({
                  where: { postId: targetId, status: "PUBLISHED" },
                  orderBy: { createdAt: "asc" },
                  take: 200,
              })
            : await Prisma.assetListingComment.findMany({
                  where: { listingId: targetId, status: "PUBLISHED" },
                  orderBy: { createdAt: "asc" },
                  take: 200,
              });
    const reviews =
        targetType === "post"
            ? await Prisma.marketplacePostReview.findMany({
                  where: { postId: targetId, status: "PUBLISHED" },
                  orderBy: { createdAt: "desc" },
                  take: 100,
              })
            : await Prisma.assetBuyerReview.findMany({
                  where: { listingId: targetId, status: "PUBLISHED" },
                  orderBy: { createdAt: "desc" },
                  take: 100,
              });
    const ratingAggregate =
        targetType === "post"
            ? await Prisma.marketplacePostReview.aggregate({
                  where: { postId: targetId, status: "PUBLISHED" },
                  _avg: { score: true },
                  _count: { _all: true },
              })
            : await Prisma.assetBuyerReview.aggregate({
                  where: { listingId: targetId, status: "PUBLISHED" },
                  _avg: { score: true },
                  _count: { _all: true },
              });
    const average =
        ratingAggregate._avg.score === null
            ? null
            : Number(ratingAggregate._avg.score.toFixed(1));
    const session = resolveSessionFromRequest(req);
    const canReviewUserId =
        targetType === "post" &&
        Boolean(session?.user.id) &&
        session?.user.id !== target.ownerId
            ? session?.user.id
            : null;
    const canReview = canReviewUserId
        ? await hasRespondedToPost(canReviewUserId, targetId)
        : false;

    // These rows carry Discord snowflakes in authorId / buyerId / sellerId, and
    // this endpoint has no auth gate. Returning them raw handed any anonymous
    // caller a list of real Discord accounts to contact off-platform, the
    // exact identifiers the rest of the marketplace redacts. Resolve a display
    // name for everyone, and give the snowflake to nobody who is signed out.
    const authorIdOf = (row: Record<string, unknown>) =>
        typeof row.authorId === "string"
            ? row.authorId
            : typeof row.buyerId === "string"
              ? row.buyerId
              : null;

    const identityIds = [...comments, ...reviews]
        .map((row) => authorIdOf(row as Record<string, unknown>))
        .filter((id): id is string => Boolean(id));
    const summaries = identityIds.length
        ? await resolveMiddlemanUserSummaries(identityIds)
        : new Map<string, { username: string; avatarUrl: string | null }>();

    const isSignedIn = Boolean(session?.user.id);
    const presentRow = <T extends Record<string, unknown>>(row: T) => {
        const identityId = authorIdOf(row);
        const summary = identityId ? summaries.get(identityId) : undefined;
        const presented: Record<string, unknown> = {
            ...row,
            // A stable label the UI can render instead of a snowflake. "Member"
            // rather than a truncated id, which would still be an identifier.
            authorLabel: summary?.username ?? "Member",
            authorAvatarUrl: summary?.avatarUrl ?? null,
        };
        if (!isSignedIn) {
            presented.authorId = null;
            presented.buyerId = null;
            presented.sellerId = null;
            presented.upvoterIds = undefined;
        }
        return presented;
    };

    return res.json({
        success: true,
        comments: comments.map(presentRow),
        reviews: reviews.map(presentRow),
        rating: { average, count: ratingAggregate._count._all },
        canReview,
    });
}

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const targetType = parseTargetType(req.body?.targetType);
    const targetId =
        typeof req.body?.targetId === "string" ? req.body.targetId.trim() : "";
    const kind = req.body?.kind === "review" ? "review" : "comment";
    const body =
        typeof req.body?.body === "string"
            ? sanitizeUserText(req.body.body).trim().slice(0, 1600)
            : "";
    if (!targetType || !targetId) {
        return res.status(400).json({
            success: false,
            error: "Valid targetType and targetId are required.",
        });
    }
    if (body.length < (kind === "review" ? 8 : 2)) {
        return res.status(400).json({
            success: false,
            error:
                kind === "review"
                    ? "Review must be at least 8 characters."
                    : "Comment must be at least 2 characters.",
        });
    }

    const target = await resolveTarget(targetType, targetId);
    if (!target) {
        return res.status(404).json({ success: false, error: "Listing not found." });
    }

    if (kind === "review") {
        if (targetType === "asset") {
            return res.status(400).json({
                success: false,
                error: "Asset reviews require a verified purchase.",
            });
        }
        if (target.ownerId === session.user.id) {
            return res.status(400).json({
                success: false,
                error: "You cannot review your own listing.",
            });
        }
        if (!(await hasRespondedToPost(session.user.id, targetId))) {
            return res.status(403).json({
                success: false,
                error: "Only buyers who responded to this listing can leave a review.",
            });
        }
        const score = parseScore(req.body?.score);
        if (score === null) {
            return res.status(400).json({
                success: false,
                error: "Review score must be from 1 to 5.",
            });
        }
        const review = await Prisma.marketplacePostReview.upsert({
            where: {
                postId_authorId: {
                    postId: targetId,
                    authorId: session.user.id,
                },
            },
            update: { score, body, status: "PUBLISHED" },
            create: {
                postId: targetId,
                authorId: session.user.id,
                score,
                body,
                status: "PUBLISHED",
            },
        });
        return res.json({ success: true, review });
    }

    const parentId =
        typeof req.body?.parentId === "string" && req.body.parentId.trim()
            ? req.body.parentId.trim()
            : null;
    if (parentId) {
        const parent =
            targetType === "post"
                ? await Prisma.marketplacePostComment.findFirst({
                      where: { id: parentId, postId: targetId, status: "PUBLISHED" },
                      select: { id: true },
                  })
                : await Prisma.assetListingComment.findFirst({
                      where: {
                          id: parentId,
                          listingId: targetId,
                          status: "PUBLISHED",
                      },
                      select: { id: true },
                  });
        if (!parent) {
            return res.status(400).json({
                success: false,
                error: "Reply target was not found.",
            });
        }
    }

    const comment =
        targetType === "post"
            ? await Prisma.marketplacePostComment.create({
                  data: {
                      postId: targetId,
                      authorId: session.user.id,
                      parentId,
                      body,
                  },
              })
            : await Prisma.assetListingComment.create({
                  data: {
                      listingId: targetId,
                      authorId: session.user.id,
                      parentId,
                      body,
                  },
              });
    return res.json({ success: true, comment });
}
