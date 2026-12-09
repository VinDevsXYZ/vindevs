// Member-authored posts in the home feed.
//
// THE HOME FEED IS PUBLIC AND INDEXABLE. Author identity therefore goes
// through the marketplace's redaction choke point for anyone who is not signed
// in: `buildPublicIdentityMap` strips the Discord snowflake out of a CDN avatar
// URL and declines to hand back a raw tag. A signed-in reader can already see
// these people across the marketplace, so they get the real name and picture.
//
// Writing this in the service rather than in a loader is deliberate: there is
// now more than one way to reach a post (the feed, a notification, a profile),
// and the redaction has to hold on all of them.

import type { FeedReplyView, HomeFeedPost } from "@contracts/home";
import { randomUUID } from "node:crypto";
import { Prisma } from "@/utils/prisma";
import {
    buildPublicIdentityMap,
    publicIdentityFor,
    type PublicIdentity,
} from "@/services/AuthService/marketplaceAccess";
import { createUserNotification } from "@/services/UserNotificationService";
import { checkFeedMediaSafety } from "./nudityCheck";

export const FEED_POST_MAX_LENGTH = 3000;
export const FEED_PAGE_SIZE = 20;

/** Trims, collapses runaway blank lines, and rejects an empty or oversized body. */
export const normalizeFeedBody = (input: unknown): string | { error: string } => {
    if (typeof input !== "string") return { error: "Write something first." };
    const body = input.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (!body) return { error: "Write something first." };
    if (body.length > FEED_POST_MAX_LENGTH)
        return {
            error: `Keep a post under ${FEED_POST_MAX_LENGTH.toLocaleString("en-US")} characters.`,
        };
    return body;
};

const MENTION_PATTERN = /(^|[\s(])@([A-Za-z0-9_.-]{2,32})\b/g;

function extractMentionTokens(body: string): string[] {
    const tokens = new Set<string>();
    for (const match of body.matchAll(MENTION_PATTERN)) {
        const handle = match[2]?.trim().toLowerCase();
        if (handle) tokens.add(handle);
        if (tokens.size >= 5) break;
    }
    return [...tokens];
}

async function notifyFeedMentions(
    postId: string,
    actorId: string,
    body: string,
) {
    const handles = extractMentionTokens(body);
    if (!handles.length) return;
    const identities = await Prisma.authIdentity
        .findMany({
            select: { userId: true, displayName: true },
            take: 500,
        })
        .catch(() => []);
    const notified = new Set<string>();
    for (const identity of identities) {
        if (!identity.displayName || identity.userId === actorId) continue;
        const normalized = identity.displayName
            .trim()
            .toLowerCase()
            .replace(/\s+/g, "");
        const exact = identity.displayName.trim().toLowerCase();
        if (handles.includes(normalized) || handles.includes(exact)) {
            if (notified.has(identity.userId)) continue;
            notified.add(identity.userId);
            await createUserNotification({
                userId: identity.userId,
                actorId,
                kind: "FEED_MENTION",
                title: "Someone mentioned you in a post",
                body: body.slice(0, 140),
                targetHref: `/#post-${postId}`,
            }).catch(() => null);
        }
    }
}

export const createFeedPost = async (authorId: string, rawBody: string) => {
    const body = normalizeFeedBody(rawBody);
    if (typeof body !== "string") return body;
    const safety = await checkFeedMediaSafety(body);
    if ("error" in safety) return safety;
    const post = await Prisma.feedPost.create({
        data: { id: randomUUID(), authorId, body },
    });
    void notifyFeedMentions(post.id, authorId, body);
    return { id: post.id };
};

export const deleteFeedPost = async (postId: string, userId: string) => {
    // Soft delete, and only the author's own post. The filter is part of the
    // write rather than a separate read, so there is no window between the
    // ownership check and the delete.
    const result = await Prisma.feedPost.updateMany({
        where: { id: postId, authorId: userId, deletedAt: null },
        data: { deletedAt: new Date() },
    });
    return result.count > 0;
};

/**
 * Idempotent like toggle. The unique (postId, userId) pair is what makes a
 * double-click or a retried request a no-op rather than two likes, and
 * `likeCount` is recomputed from the rows instead of being incremented, so it
 * cannot drift away from the truth.
 */
export const toggleFeedPostLike = async (postId: string, userId: string) => {
    const post = await Prisma.feedPost.findFirst({
        where: { id: postId, deletedAt: null },
    });
    if (!post) return null;

    const existing = await Prisma.feedPostLike.findFirst({
        where: { postId, userId },
    });
    if (existing) {
        await Prisma.feedPostLike.delete({ where: { id: existing.id } });
    } else {
        await Prisma.feedPostLike.create({
            data: { id: randomUUID(), postId, userId },
        });
        // Nobody wants to be told they liked their own post.
        if (post.authorId !== userId) {
            await createUserNotification({
                userId: post.authorId,
                actorId: userId,
                kind: "FEED_POST_LIKED",
                title: "Someone liked your post",
                body: post.body.slice(0, 140),
                targetHref: `/#post-${post.id}`,
            }).catch(() => null);
        }
    }

    const likeCount = await Prisma.feedPostLike.count({ where: { postId } });
    await Prisma.feedPost.update({
        where: { id: postId },
        data: { likeCount },
    });
    return { likeCount, liked: !existing };
};

type FeedViewer = { viewerId: string | null; canSeeIdentities: boolean };

async function readFeedAuthors(authorIds: string[], viewer: FeedViewer) {
    const uniqueIds = [...new Set(authorIds)];
    const [identities, publicPortfolios, userProfiles, followRows] =
        await Promise.all([
            buildPublicIdentityMap(uniqueIds).catch(
                () => new Map<string, PublicIdentity>(),
            ),
            Prisma.portfolio
                .findMany({
                    where: { discordId: { in: uniqueIds }, isPublic: true },
                    select: {
                        discordId: true,
                        slug: true,
                        title: true,
                        tagline: true,
                        bio: true,
                        availability: true,
                        focusAreas: true,
                    },
                })
                .catch(() => []),
            viewer.canSeeIdentities
                ? Prisma.userProfile
                      .findMany({
                          where: { discordId: { in: uniqueIds } },
                          select: {
                              discordId: true,
                              profileHeadline: true,
                              profileAboutText: true,
                              profileBannerUrl: true,
                              profileAvatarUrl: true,
                          },
                      })
                      .catch(() => [])
                : Promise.resolve([]),
            Prisma.feedFollow
                .findMany({
                    where: { authorId: { in: uniqueIds } },
                    select: { authorId: true },
                })
                .catch(() => []),
        ]);

    const portfolioByAuthor = new Map<
        string,
        (typeof publicPortfolios)[number]
    >();
    for (const item of publicPortfolios) {
        if (!portfolioByAuthor.has(item.discordId)) {
            portfolioByAuthor.set(item.discordId, item);
        }
    }

    const profileByAuthor = new Map<string, (typeof userProfiles)[number]>();
    for (const item of userProfiles) {
        profileByAuthor.set(item.discordId, item);
    }

    const followerCounts = new Map<string, number>();
    for (const row of followRows) {
        followerCounts.set(
            row.authorId,
            (followerCounts.get(row.authorId) ?? 0) + 1,
        );
    }

    const names = new Map<
        string,
        { displayName: string | null; avatarUrl: string | null }
    >();
    if (viewer.canSeeIdentities) {
        const rows = await Prisma.authIdentity
            .findMany({
                where: { userId: { in: uniqueIds } },
                orderBy: { updatedAt: "desc" },
                select: { userId: true, displayName: true, avatarUrl: true },
            })
            .catch(() => []);
        for (const row of rows) {
            if (!names.has(row.userId)) names.set(row.userId, row);
        }
    }

    return (authorId: string) => {
        const publicIdentity = publicIdentityFor(identities, authorId);
        const signedInIdentity = names.get(authorId);
        const displayName =
            signedInIdentity?.displayName?.trim() || publicIdentity.displayName;
        const isViewer = authorId === viewer.viewerId;
        const portfolio = portfolioByAuthor.get(authorId);
        const profile = profileByAuthor.get(authorId);
        const profileHref = isViewer
            ? "/profile"
            : portfolio?.slug
              ? `/portfolios/${encodeURIComponent(portfolio.slug)}`
              : `/portfolios?search=${encodeURIComponent(displayName)}`;
        return {
            name: displayName,
            avatarUrl:
                profile?.profileAvatarUrl ??
                signedInIdentity?.avatarUrl ??
                publicIdentity.avatarUrl,
            profileHref,
            headline:
                profile?.profileHeadline?.trim() ||
                portfolio?.tagline?.trim() ||
                null,
            bio:
                profile?.profileAboutText?.trim() ||
                portfolio?.bio?.trim() ||
                null,
            bannerUrl: profile?.profileBannerUrl ?? null,
            availability: portfolio?.availability ?? null,
            skills: portfolio?.focusAreas?.slice(0, 4) ?? [],
            portfolioSlug: portfolio?.slug ?? null,
            portfolioTitle: portfolio?.title ?? null,
            followerCount: followerCounts.get(authorId) ?? 0,
            isViewer,
        };
    };
}

export const listFeedPosts = async (options: FeedViewer & {
    limit?: number;
    followingOnly?: boolean;
}): Promise<HomeFeedPost[]> => {
    const following = options.viewerId
        ? await Prisma.feedFollow.findMany({
            where: { followerId: options.viewerId },
            select: { authorId: true },
        })
        : [];
    const authorIds = new Set(following.map(({ authorId }) => authorId));
    if (options.followingOnly && authorIds.size === 0) return [];
    const posts = await Prisma.feedPost.findMany({
        where: {
            deletedAt: null,
            ...(options.followingOnly ? { authorId: { in: [...authorIds] } } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: Math.max(1, Math.min(options.limit ?? FEED_PAGE_SIZE, 50)),
    });
    if (!posts.length) return [];

    const [readAuthor, likes] = await Promise.all([
        readFeedAuthors(posts.map((post) => post.authorId), options),
        options.viewerId ? Prisma.feedPostLike.findMany({
            where: { userId: options.viewerId, postId: { in: posts.map((post) => post.id) } },
            select: { postId: true },
        }) : [],
    ]);
    const likedIds = new Set(likes.map(({ postId }) => postId));

    return posts.map((post) => ({
        id: post.id,
        body: post.body,
        createdAt: post.createdAt.toISOString(),
        author: readAuthor(post.authorId),
        likeCount: post.likeCount,
        likedByViewer: likedIds.has(post.id),
        followedByViewer: authorIds.has(post.authorId),
        canDelete: post.authorId === options.viewerId,
    }));
};

export const findFeedPost = (id: string) =>
    Prisma.feedPost.findFirst({
        where: { id, deletedAt: null },
        select: { id: true, authorId: true, body: true },
    });

export async function readFeedReplies(postId: string, viewer: FeedViewer): Promise<FeedReplyView[]> {
    const replies = await Prisma.feedReply.findMany({
        where: { postId, deletedAt: null },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 100,
    });
    if (!replies.length) return [];
    const readAuthor = await readFeedAuthors(replies.map((reply) => reply.authorId), viewer);
    return replies.reverse().map((reply) => ({
        id: reply.id,
        parentReplyId: reply.parentReplyId ?? null,
        body: reply.body,
        createdAt: reply.createdAt.toISOString(),
        author: readAuthor(reply.authorId),
        canDelete: reply.authorId === viewer.viewerId,
    }));
}

export async function createFeedReply(
    postId: string,
    authorId: string,
    body: string,
    parentReplyId?: string | null,
) {
    const safety = await checkFeedMediaSafety(body);
    if ("error" in safety) return safety;
    let validParentId: string | null = null;
    if (parentReplyId) {
        const parent = await Prisma.feedReply.findFirst({
            where: { id: parentReplyId, postId, deletedAt: null },
            select: { id: true },
        });
        if (parent) validParentId = parent.id;
    }
    const created = await Prisma.feedReply.create({
        data: { postId, authorId, body, parentReplyId: validParentId },
        select: { id: true },
    });
    void notifyFeedMentions(postId, authorId, body);
    return created;
}

export async function removeFeedReply(postId: string, id: string, authorId: string) {
    const { count } = await Prisma.feedReply.updateMany({
        where: { id, postId, authorId, deletedAt: null },
        data: { deletedAt: new Date() },
    });
    return count > 0;
}

export async function setFeedFollow(followerId: string, authorId: string, following: boolean) {
    if (following) {
        await Prisma.feedFollow.upsert({
            where: { followerId_authorId: { followerId, authorId } },
            create: { followerId, authorId },
            update: {},
        });
    } else {
        await Prisma.feedFollow.deleteMany({ where: { followerId, authorId } });
    }
}
