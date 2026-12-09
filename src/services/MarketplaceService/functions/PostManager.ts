// Dependencies
import { Prisma, generateId } from "@utils/prisma";
import { customAlphabet } from "nanoid";
import { container } from "@sapphire/framework";
import {
    type TextChannel,
    ChannelType,
    DiscordAPIError,
    RESTJSONErrorCodes,
} from "discord.js";
import {
    resolveMarketplaceChannelId,
    resolveLoggingChannelId,
} from "../config";
import { getAllGuilds } from "@/services/GuildService";
import GeneratePostPreview from "./Posts/GeneratePublicPreview";
import GenerateLogEmbed from "./Posts/GenerateLogEmbed";
import { resolveSkillRoleKey } from "@/services/SkillRoleService";
import { recordMarketplaceHistory } from "@/services/MarketplaceService/userData";
import { backfillMarketplaceCreatedAt } from "@/services/MarketplaceService/utils/backfillCreatedAt";
import {
    isHiddenGuildId,
    isHiddenGuildScopedRecord,
} from "@/services/GuildVisibilityService";
import {
    EDITABLE_MARKETPLACE_POST_STATUSES,
    MARKETPLACE_POST_LIFETIME_MS,
    MARKETPLACE_POST_RETENTION_DAYS,
    MARKETPLACE_REVISION_REMINDER_MS,
    MARKETPLACE_REVISION_TIMEOUT_MS,
} from "@/services/MarketplaceService/constants";
import { deleteOwnedAssetUpload } from "@/services/AssetMarketplaceService/storage";
import { createUserNotification } from "@/services/UserNotificationService";
import Configuration from "@/Configuration";
import {
    buildStandardDmEmbed,
    sendUserDirectMessage,
} from "@/services/MessagingService";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import Colours from "@utils/Colours";

type DeliveryResult = {
    guildId: string;
    guildName: string;
    channelId: string;
    messageId: string;
    url: string;
    isNew: boolean;
};

// ID Generator
const idAlphabet = customAlphabet("0123456789", 18);
const REVIEW_MESSAGE_DELETION_ENABLED = true;

const normalizeBaseUrl = (value: string) => value.replace(/\/+$/, "");

const buildMarketplaceBuilderUrl = (postId: string) => {
    const baseUrl = normalizeBaseUrl(Configuration.webApp.baseUrl);
    return `${baseUrl}/marketplace/create?post=${encodeURIComponent(postId)}`;
};

export const findEditableMarketplacePost = async (
    author_id: string,
    guildId: string
) => {
    return Prisma.marketplacePost.findFirst({
        where: {
            post_status: {
                in: [...EDITABLE_MARKETPLACE_POST_STATUSES],
            },
            author_id,
            guildId,
        },
        orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
    });
};

export const FillPost = async function (author_id: string, guildId: string) {
    if (isHiddenGuildId(guildId)) {
        throw new Error("This guild is not available for marketplace posts.");
    }
    await backfillMarketplaceCreatedAt();

    // Fetch Existing Post Data
    let postData = await findEditableMarketplacePost(author_id, guildId);

    // If Not Exist
    if (!postData) {
        postData = await Prisma.marketplacePost.create({
            data: {
                post_id: idAlphabet(),
                post_status: "Draft",

                author_id,
                guildId,
                sourceGuildId: guildId,
                origin: "Discord",
            },
        });
    } else if (!postData.guildId) {
        postData = await Prisma.marketplacePost.update({
            where: {
                post_id: postData.post_id,
            },
            data: {
                guildId,
                sourceGuildId: guildId,
            },
        });
    }

    // Return Post Data
    return postData;
};

export const FetchPost = async function (post_id: string) {
    // Fetch Existing Post Data
    const postData = await Prisma.marketplacePost.findFirst({
        where: {
            post_id,
        },
        include: {
            attachedPortfolio: {
                select: {
                    id: true,
                    slug: true,
                    title: true,
                    tagline: true,
                },
            },
        },
    });
    if (!postData || isHiddenGuildScopedRecord(postData)) return null;

    // Return Post Data
    return postData;
};

export const fetchMarketplaceChannel = async (
    guildId: string,
    category: string,
    role: string
): Promise<TextChannel | null> => {
    try {
        const sapphireClient = container.client;

        const marketplaceChannel =
            (await resolveMarketplaceChannelId(guildId, category, role)) ??
            null;
        if (!marketplaceChannel) {
            return null;
        }

        const fetchMarketplaceChannel =
            sapphireClient.channels.cache.find(
                (c) => c.id === marketplaceChannel
            ) || (await sapphireClient.channels.fetch(marketplaceChannel));
        if (
            !fetchMarketplaceChannel ||
            fetchMarketplaceChannel.type !== ChannelType.GuildText
        ) {
            throw new Error("Could not fetch Marketplace Channel.");
        }

        return fetchMarketplaceChannel;
    } catch (e) {
        console.log("Failed to fetch Marketplace Channel: ", e);
        return null;
    }
};

export const fetchMarketplaceLogChannel = async (
    guildId: string
): Promise<TextChannel | null> => {
    try {
        const sapphireClient = container.client;
        const logChannelId = await resolveLoggingChannelId(guildId);
        if (!logChannelId) {
            throw new Error("Marketplace log channel not configured.");
        }

        const channel =
            sapphireClient.channels.cache.find(
                (c) => c.id === logChannelId
            ) || (await sapphireClient.channels.fetch(logChannelId));

        if (!channel || channel.type !== ChannelType.GuildText) {
            throw new Error("Marketplace log channel is not a text channel.");
        }

        return channel as TextChannel;
    } catch (error) {
        console.log("Failed to fetch Marketplace Log Channel:", error);
        return null;
    }
};

export const publishMarketplacePostNetwork = async ({
    post,
    category,
    role,
    recordHistory = true,
}: {
    post: Awaited<ReturnType<typeof FetchPost>>;
    category: string;
    role: string;
    recordHistory?: boolean;
}) => {
    if (!post || isHiddenGuildScopedRecord(post)) return [];

    const normalizedRole = role ? resolveSkillRoleKey(role) : "";
    const ensureGuildEligibility = async (_guildId: string) => true;

    const [guilds, existingDeliveries] = await Promise.all([
        getAllGuilds(),
        Prisma.marketplacePostDelivery.findMany({
            where: { postId: post.post_id },
        }),
    ]);

    const guildMap = new Map(guilds.map((guild) => [guild.id, guild]));

    const priorDeliveries = new Map<string, DeliveryResult>();
    for (const delivery of existingDeliveries) {
        const guild = guildMap.get(delivery.guildId);
        priorDeliveries.set(delivery.guildId, {
            guildId: delivery.guildId,
            guildName: guild?.name ?? delivery.guildId,
            channelId: delivery.channelId,
            messageId: delivery.messageId,
            url: `https://discord.com/channels/${delivery.guildId}/${delivery.channelId}/${delivery.messageId}`,
            isNew: false,
        });
    }

    const results: DeliveryResult[] = Array.from(priorDeliveries.values());

    for (const guild of guilds) {
        if (!guild.id) continue;
        if (!(await ensureGuildEligibility(guild.id))) continue;
        if (priorDeliveries.has(guild.id)) continue;
        try {
            const channel = await fetchMarketplaceChannel(
                guild.id,
                category,
                normalizedRole || role
            );
            if (!channel) continue;

            const preview = await GeneratePostPreview(post.post_id, {
                hasButtons: true,
            });
            if (!preview) continue;

            const message = await channel.send({
                components: [preview],
                flags: "IsComponentsV2",
            });

            await Prisma.marketplacePostDelivery.create({
                data: {
                    postId: post.post_id,
                    guildId: guild.id,
                    channelId: channel.id,
                    messageId: message.id,
                },
            });

            results.push({
                guildId: guild.id,
                guildName: guild.name,
                channelId: channel.id,
                messageId: message.id,
                url: message.url,
                isNew: true,
            });
        } catch (error) {
            console.error(
                `Failed to publish marketplace post ${post.post_id} to guild ${guild.id}:`,
                error
            );
        }
    }

    if (recordHistory && post?.author_id) {
        try {
            await recordMarketplaceHistory(post.author_id, post.post_id, "published", {
                deliveries: results.map((delivery) => ({
                    guildId: delivery.guildId,
                    channelId: delivery.channelId,
                    url: delivery.url,
                    isNew: delivery.isNew,
                })),
            });
        } catch (error) {
            console.error("Failed to record publish history entry:", error);
        }
    }

    return results;
};

export const refreshMarketplacePostNetwork = async () => {
    const approvedPosts = await Prisma.marketplacePost.findMany({
        where: {
            post_status: "Approved",
            post_category: { not: null },
            post_role: { not: null },
        },
        select: {
            post_id: true,
        },
    });

    let refreshedPosts = 0;
    let editedMessages = 0;
    let removedDeliveries = 0;
    let createdDeliveries = 0;
    let failedPosts = 0;

    for (const entry of approvedPosts) {
        try {
            const post = await FetchPost(entry.post_id);
            if (!post || !post.post_category || !post.post_role) {
                continue;
            }

            const deliveries = await Prisma.marketplacePostDelivery.findMany({
                where: { postId: post.post_id },
            });

            for (const delivery of deliveries) {
                try {
                    const channel =
                        container.client.channels.cache.get(delivery.channelId) ??
                        (await container.client.channels.fetch(delivery.channelId));
                    if (!channel || !channel.isTextBased()) {
                        await Prisma.marketplacePostDelivery.delete({
                            where: { id: delivery.id },
                        });
                        removedDeliveries += 1;
                        continue;
                    }

                    const message = await channel.messages
                        .fetch(delivery.messageId)
                        .catch(() => null);
                    if (!message) {
                        await Prisma.marketplacePostDelivery.delete({
                            where: { id: delivery.id },
                        });
                        removedDeliveries += 1;
                        continue;
                    }

                    const preview = await GeneratePostPreview(post.post_id, {
                        hasButtons: true,
                    });
                    if (!preview) continue;

                    await message
                        .edit({
                            components: [preview],
                        })
                        .catch(() => null);
                    editedMessages += 1;
                } catch {
                    await Prisma.marketplacePostDelivery
                        .delete({
                            where: { id: delivery.id },
                        })
                        .catch(() => null);
                    removedDeliveries += 1;
                }
            }

            const normalizedRole = post.post_role
                ? resolveSkillRoleKey(post.post_role)
                : "";
            const results = await publishMarketplacePostNetwork({
                post,
                category: post.post_category,
                role: normalizedRole || post.post_role,
                recordHistory: false,
            });
            createdDeliveries += results.filter((delivery) => delivery.isNew).length;

            const routeGuildId = post.sourceGuildId ?? post.guildId ?? null;
            const primaryDelivery =
                results.find((delivery) => delivery.guildId === routeGuildId) ??
                results[0] ??
                null;
            if (primaryDelivery) {
                await Prisma.marketplacePost.update({
                    where: { post_id: post.post_id },
                    data: {
                        post_message_url: primaryDelivery.url,
                        post_message_id: primaryDelivery.messageId,
                        crossposted: results.length > 1,
                    },
                });
            }

            refreshedPosts += 1;
        } catch (error) {
            failedPosts += 1;
            console.error(
                `Failed to refresh marketplace post deliveries for ${entry.post_id}:`,
                error
            );
        }
    }

    return {
        scanned: approvedPosts.length,
        refreshedPosts,
        editedMessages,
        removedDeliveries,
        createdDeliveries,
        failedPosts,
    };
};

export const repostMarketplacePost = async ({
    sourcePostId,
    userId,
}: {
    sourcePostId: string;
    userId: string;
}) => {
    const sourcePost = await Prisma.marketplacePost.findUnique({
        where: { post_id: sourcePostId },
    });
    if (
        !sourcePost ||
        sourcePost.author_id !== userId ||
        isHiddenGuildScopedRecord(sourcePost)
    ) {
        throw new Error("Marketplace post not found.");
    }
    if (!["Approved", "Expired"].includes(sourcePost.post_status)) {
        throw new Error("Only approved or expired posts can be reposted.");
    }
    if (!sourcePost.post_category || !sourcePost.post_role) {
        throw new Error(
            "This post is missing required category or role data. Please edit the draft instead."
        );
    }

    const now = new Date();
    const newPostId = generateId();
    const created = await Prisma.marketplacePost.create({
        data: {
            post_id: newPostId,
            post_status: "Approved",
            post_title: sourcePost.post_title ?? "Untitled",
            post_description: sourcePost.post_description ?? null,
            post_thumbnail: sourcePost.post_thumbnail ?? null,
            portfolioUrl: sourcePost.portfolioUrl ?? null,
            post_category: sourcePost.post_category,
            post_role: sourcePost.post_role,
            payment_method: sourcePost.payment_method,
            payment_usd: sourcePost.payment_usd,
            payment_robux: sourcePost.payment_robux,
            payment_percentage: sourcePost.payment_percentage,
            author_id: userId,
            origin: sourcePost.origin ?? "Web",
            guildId: sourcePost.guildId,
            sourceGuildId: sourcePost.sourceGuildId ?? sourcePost.guildId,
            attachedPortfolioId: sourcePost.attachedPortfolioId ?? null,
            decorationId: sourcePost.decorationId ?? null,
            premium_colour: sourcePost.premium_colour ?? null,
            premium_thumbnail: sourcePost.premium_thumbnail ?? null,
            createdAt: now,
        },
    });

    const deliveries = await publishMarketplacePostNetwork({
        post: await FetchPost(created.post_id),
        category: sourcePost.post_category,
        role: sourcePost.post_role,
    });
    if (!deliveries.length) {
        await Prisma.marketplacePost
            .delete({ where: { post_id: newPostId } })
            .catch(() => null);
        throw new Error(
            "No delivery channels were available for that role. Update your network setup or skill role access before reposting."
        );
    }

    const primaryDelivery = deliveries[0];
    await Prisma.marketplacePost.update({
        where: { post_id: newPostId },
        data: {
            post_message_url: primaryDelivery.url,
            post_message_id: primaryDelivery.messageId,
            crossposted: deliveries.length > 1,
        },
    });
    await recordMarketplaceHistory(userId, newPostId, "reposted", {
        sourcePostId,
        deliveries: deliveries.map((delivery) => ({
            guildId: delivery.guildId,
            channelId: delivery.channelId,
            url: delivery.url,
            isNew: delivery.isNew,
        })),
    });

    return {
        postId: newPostId,
        messageUrl: primaryDelivery.url,
        deliveries,
    };
};

const removeMarketplacePostDeliveries = async (postId: string) => {
    if (!container.client.isReady()) return 0;

    const [post, deliveries] = await Promise.all([
        Prisma.marketplacePost.findUnique({
            where: { post_id: postId },
            select: {
                post_message_id: true,
                post_category: true,
                post_role: true,
                guildId: true,
                sourceGuildId: true,
            },
        }),
        Prisma.marketplacePostDelivery.findMany({
            where: { postId },
        }),
    ]);
    let removedDeliveries = 0;

    for (const delivery of deliveries) {
        try {
            const channel =
                container.client.channels.cache.get(delivery.channelId) ??
                (await container.client.channels.fetch(delivery.channelId));
            if (channel?.isTextBased()) {
                const message = await channel.messages
                    .fetch(delivery.messageId)
                    .catch(() => null);
                if (message) {
                    await message.delete();
                    removedDeliveries += 1;
                }
            }
            await Prisma.marketplacePostDelivery.delete({
                where: { id: delivery.id },
            });
        } catch (error) {
            console.warn(
                `Failed to remove expired marketplace delivery ${delivery.messageId}:`,
                error
            );
            // Unreachable channel/guild (kicked, deleted, no access): the
            // message cannot be deleted by us, so GC the row like
            // refreshMarketplacePostNetwork does, otherwise the retention
            // sweep's remaining-deliveries gate would stall this post forever.
            await Prisma.marketplacePostDelivery
                .delete({ where: { id: delivery.id } })
                .catch(() => null);
        }
    }

    if (
        post?.post_message_id &&
        post.post_category &&
        post.post_role &&
        (post.sourceGuildId || post.guildId)
    ) {
        const channel = await fetchMarketplaceChannel(
            post.sourceGuildId ?? post.guildId!,
            post.post_category,
            post.post_role
        );
        const message = await channel?.messages
            .fetch(post.post_message_id)
            .catch(() => null);
        if (message) {
            await message.delete().catch(() => null);
            removedDeliveries += 1;
        }
    }

    await Prisma.marketplacePost.update({
        where: { post_id: postId },
        data: {
            post_message_id: null,
            post_message_url: null,
            crossposted: false,
        },
    });

    return removedDeliveries;
};

const OWNED_MEDIA_PATH_PREFIX = "/api/media/assets/previews/";

/** Resolve a post image URL to the author's own self-hosted media file, or
 *  null when the image is hotlinked externally (nothing to delete) or the
 *  path belongs to a different user (never touched by this sweep). */
const resolveOwnedMediaPath = (
    rawUrl: string | null | undefined,
    authorId: string
) => {
    const value = rawUrl?.trim();
    if (!value) return null;
    try {
        const url = new URL(value, Configuration.webApp.baseUrl);
        const origin = new URL(Configuration.webApp.baseUrl).origin;
        if (url.origin !== origin) return null;
        const ownPrefix = `${OWNED_MEDIA_PATH_PREFIX}${encodeURIComponent(authorId)}/`;
        if (!url.pathname.startsWith(ownPrefix)) return null;
        const fileName = decodeURIComponent(
            url.pathname.slice(ownPrefix.length)
        );
        if (!fileName || fileName.includes("/")) return null;
        return { mediaPath: url.pathname, fileName };
    } catch {
        return null;
    }
};

type RetiredImageCandidate = {
    postId: string;
    authorId: string;
    mediaPath: string;
    fileName: string;
};

/** Uploaded file names are unique 18-char nanoids, so a substring match on
 *  the file name is a precise cross-user, variant-tolerant reference check:
 *  it catches absolute URLs, signed ?expires=&signature= variants, and
 *  references stored by OTHER users, all of which exact-path equality
 *  (isOwnedMediaReferenceInUse) misses. */
const isRetiredImageStillReferenced = async (fileName: string) => {
    const [post, assetMedia, assetListing, profile, portfolio, portfolioMedia] =
        await Promise.all([
            Prisma.marketplacePost.findFirst({
                where: {
                    OR: [
                        { post_thumbnail: { contains: fileName } },
                        { premium_thumbnail: { contains: fileName } },
                    ],
                },
                select: { post_id: true },
            }),
            Prisma.assetMedia.findFirst({
                where: { url: { contains: fileName } },
                select: { id: true },
            }),
            Prisma.assetListing.findFirst({
                where: {
                    OR: [
                        { thumbnailUrl: { contains: fileName } },
                        { watermarkUrl: { contains: fileName } },
                    ],
                },
                select: { id: true },
            }),
            Prisma.userProfile.findFirst({
                where: { profileBannerUrl: { contains: fileName } },
                select: { discordId: true },
            }),
            Prisma.portfolio.findFirst({
                where: {
                    OR: [
                        { thumbnailUrl: { contains: fileName } },
                        { highlightVideoUrl: { contains: fileName } },
                    ],
                },
                select: { id: true },
            }),
            Prisma.portfolioMedia.findFirst({
                where: { url: { contains: fileName } },
                select: { id: true },
            }),
        ]);
    if (
        post ||
        assetMedia ||
        assetListing ||
        profile ||
        portfolio ||
        portfolioMedia
    ) {
        return true;
    }

    // customLayout is Json, string filters cannot see into it, so scan the
    // serialized layouts in memory.
    const layouts = await Prisma.portfolio.findMany({
        select: { customLayout: true },
    });
    return layouts.some((entry) =>
        JSON.stringify(entry.customLayout ?? null).includes(fileName)
    );
};

/** Delete self-hosted images that belonged to removed posts. Asset and
 *  portfolio media survive the cross-feature reference check above, and
 *  deleteOwnedAssetUpload only ever touches the author's own
 *  assets/previews namespace (never assets/files deliverables). */
const deleteRetiredPostImages = async (
    candidates: RetiredImageCandidate[]
) => {
    if (!candidates.length) return 0;

    let deleted = 0;
    const seen = new Set<string>();
    for (const candidate of candidates) {
        const dedupeKey = `${candidate.authorId}:${candidate.fileName}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        try {
            if (await isRetiredImageStillReferenced(candidate.fileName)) {
                continue;
            }
            await deleteOwnedAssetUpload({
                userId: candidate.authorId,
                publicPath: candidate.mediaPath,
            });
            deleted += 1;
        } catch (error) {
            console.warn(
                `Failed to delete retired marketplace image for post ${candidate.postId}:`,
                error
            );
        }
    }
    return deleted;
};

const RETENTION_NOTIFICATION_KEY = "marketplace_post_removed";

/** Storage-cost retention sweep: published posts are hard-removed once they
 *  hit MARKETPLACE_POST_RETENTION_DAYS. The author is DM'd a full copy of
 *  the listing, a durable web notification is recorded, the removal is
 *  logged to the central staff server, and any self-hosted images the post
 *  owned are deleted. Asset listings are exempt by design, this sweep only
 *  ever touches MarketplacePost rows and their author-owned preview images. */
let retentionSweepInFlight = false;

export const sweepMarketplacePostRetention = async () => {
    const emptySummary = {
        scanned: 0,
        removed: 0,
        removedDeliveries: 0,
        imagesDeleted: 0,
        notificationsSent: 0,
    };
    // Discord cleanup must complete before rows are dropped, otherwise
    // delivery messages would be orphaned with no record left to find them.
    if (!container.client?.isReady()) return emptySummary;
    // The first run after deploy can face a large legacy backlog; without a
    // latch the hourly interval would overlap the still-running startup pass
    // and double-process candidates.
    if (retentionSweepInFlight) return emptySummary;
    retentionSweepInFlight = true;
    try {
        return await runMarketplacePostRetention();
    } finally {
        retentionSweepInFlight = false;
    }
};

const runMarketplacePostRetention = async () => {
    const now = new Date();
    const cutoff = new Date(now.getTime() - MARKETPLACE_POST_LIFETIME_MS);
    const candidates = await Prisma.marketplacePost.findMany({
        where: {
            OR: [
                {
                    post_status: "Approved",
                    createdAt: { lte: cutoff },
                },
                // Legacy soft-expired rows from the pre-retention era.
                { post_status: "Expired" },
            ],
        },
        select: {
            post_id: true,
            post_status: true,
            post_title: true,
            post_description: true,
            post_category: true,
            post_role: true,
            payment_method: true,
            payment_usd: true,
            payment_robux: true,
            payment_percentage: true,
            author_id: true,
            post_thumbnail: true,
            premium_thumbnail: true,
            guildId: true,
            sourceGuildId: true,
            createdAt: true,
        },
    });

    let removed = 0;
    let removedDeliveries = 0;
    let notificationsSent = 0;
    const imageCandidates: RetiredImageCandidate[] = [];

    for (const candidate of candidates) {
        try {
            // Claim the post FIRST: while a post stays Approved, the
            // 10-minute forum reconciliation job re-publishes Approved posts
            // to any guild without a delivery row, including the ones this
            // sweep just cleaned, resurrecting retired listings mid-teardown.
            if (candidate.post_status === "Approved") {
                const claimed = await Prisma.marketplacePost.updateMany({
                    where: {
                        post_id: candidate.post_id,
                        post_status: "Approved",
                    },
                    data: { post_status: "Expired", crossposted: false },
                });
                if (!claimed.count) continue;
            }

            // Full copy of the post, captured while the row still exists.
            const preview = await GeneratePostPreview(candidate.post_id, {
                hasButtons: false,
            }).catch(() => null);

            removedDeliveries += await removeMarketplacePostDeliveries(
                candidate.post_id
            );
            const remainingDeliveries =
                await Prisma.marketplacePostDelivery.count({
                    where: { postId: candidate.post_id },
                });
            if (remainingDeliveries > 0) {
                // A Discord message could not be cleaned up this round; keep
                // the row so the next sweep retries instead of orphaning it.
                continue;
            }

            // One-shot DM dedupe: if a crash lands between the DM and the row
            // deletion, the DELIVERED nudge stops a duplicate DM on retry.
            let notification = await Prisma.marketplaceNudge.findFirst({
                where: {
                    postId: candidate.post_id,
                    key: RETENTION_NOTIFICATION_KEY,
                },
                orderBy: { createdAt: "desc" },
            });
            if (!notification) {
                notification = await Prisma.marketplaceNudge.create({
                    data: {
                        userId: candidate.author_id,
                        postId: candidate.post_id,
                        key: RETENTION_NOTIFICATION_KEY,
                        status: "PENDING",
                        metadata: { removedAt: now.toISOString() },
                    },
                });
            }

            // Textual copy from the row itself, the durable fallback when
            // the rendered preview cannot be generated (hidden guild,
            // transient error) or the composed DM is too large to send.
            const paymentSummary = [
                candidate.payment_usd ? `USD ${candidate.payment_usd}` : null,
                candidate.payment_robux
                    ? `Robux ${candidate.payment_robux}`
                    : null,
                candidate.payment_percentage
                    ? `Percentage ${candidate.payment_percentage}`
                    : null,
                candidate.payment_method ?? null,
            ]
                .filter(Boolean)
                .join(" - ");
            const textCopyLines = [
                `**Title:** ${candidate.post_title ?? "Untitled"}`,
                candidate.post_category || candidate.post_role
                    ? `**Category:** ${[candidate.post_category, candidate.post_role].filter(Boolean).join(" / ")}`
                    : null,
                paymentSummary ? `**Payment:** ${paymentSummary}` : null,
                candidate.post_description
                    ? `**Description:** ${candidate.post_description.slice(0, 1200)}${candidate.post_description.length > 1200 ? "…" : ""}`
                    : null,
            ].filter((line): line is string => Boolean(line));

            let dmDelivered = notification.status === "DELIVERED";
            if (notification.status === "PENDING") {
                const builderButtonRow = {
                    type: 1,
                    components: [
                        {
                            type: 2,
                            style: 5,
                            label: "Open Listing Builder",
                            url: `${normalizeBaseUrl(Configuration.webApp.baseUrl)}/marketplace/create`,
                        },
                    ],
                };
                const buildNotice = (withPreview: boolean) =>
                    buildStandardDmEmbed({
                        title: "Marketplace Listing Removed",
                        colour: Colours.Orange.Aerospace,
                        lines: [
                            `Your marketplace listing **${candidate.post_title ?? "Untitled"}** was automatically removed, listings are retired ${MARKETPLACE_POST_RETENTION_DAYS} days after they are posted to keep the marketplace current and storage costs down.`,
                            withPreview
                                ? "A full copy of your listing is included below for your records. You can publish a fresh listing from the builder at any time."
                                : "A copy of your listing details is included below for your records. You can publish a fresh listing from the builder at any time.",
                            ...(withPreview ? [] : textCopyLines),
                        ],
                        footer: [`Post ID: ${candidate.post_id}`],
                    });

                if (preview) {
                    dmDelivered = await sendUserDirectMessage({
                        userId: candidate.author_id,
                        embed: buildNotice(true),
                        components: [preview, builderButtonRow],
                    }).catch(() => false);
                }
                if (!dmDelivered) {
                    // No preview, or the composed message failed (e.g. too
                    // large): fall back to the textual copy.
                    dmDelivered = await sendUserDirectMessage({
                        userId: candidate.author_id,
                        embed: buildNotice(false),
                        components: [builderButtonRow],
                    }).catch(() => false);
                }
                if (dmDelivered) {
                    await Prisma.marketplaceNudge.update({
                        where: { id: notification.id },
                        data: {
                            status: "DELIVERED",
                            deliveredAt: new Date(),
                        },
                    });
                    notificationsSent += 1;
                }

                // Durable in-app record regardless of DM delivery, carries
                // the textual copy so the content survives even with DMs
                // closed.
                await createUserNotification({
                    userId: candidate.author_id,
                    kind: "MARKETPLACE_POST_REMOVED",
                    title: "Marketplace listing removed",
                    body: `"${candidate.post_title ?? "Untitled"}" was automatically removed after ${MARKETPLACE_POST_RETENTION_DAYS} days. ${dmDelivered ? "A copy was sent to your DMs." : "Enable DMs from VinDevs to receive copies of removed listings."}`,
                    targetHref: "/marketplace/create",
                    metadata: {
                        postId: candidate.post_id,
                        postTitle: candidate.post_title,
                        postCopy: textCopyLines.join("\n"),
                        removedAt: now.toISOString(),
                        retentionDays: MARKETPLACE_POST_RETENTION_DAYS,
                        dmDelivered,
                    },
                    dm: false,
                }).catch(() => null);

                // Staff log rides the same one-shot gate as the DM so a
                // crash-retry round cannot duplicate it.
                const routeGuildId =
                    candidate.sourceGuildId ?? candidate.guildId ?? null;
                const logEmbed = GenerateLogEmbed({
                    title: "POST REMOVED, RETENTION",
                    colourOverride: Colours.Orange.Aerospace,
                    additionalFields: [
                        {
                            name: "REASON",
                            value: `Automatic removal ${MARKETPLACE_POST_RETENTION_DAYS} days after posting`,
                        },
                        {
                            name: "AUTHOR",
                            value: `<@${candidate.author_id}> (${candidate.author_id})`,
                        },
                        {
                            name: "POSTED",
                            value: candidate.createdAt
                                ? new Date(candidate.createdAt).toISOString()
                                : "unknown",
                        },
                        {
                            name: "AUTHOR NOTIFIED",
                            value: dmDelivered
                                ? "DM delivered with a copy of the listing"
                                : "DM undeliverable, web notification recorded",
                        },
                        {
                            name: "POST ID",
                            value: candidate.post_id,
                        },
                    ],
                });
                const logComponents = preview
                    ? [logEmbed, preview]
                    : [logEmbed];
                const centralLog = await sendStaffLog(
                    "marketplace",
                    {
                        components: logComponents,
                        flags: "IsComponentsV2",
                    },
                    { sourceGuildId: routeGuildId ?? undefined }
                ).catch(() => ({ delivered: false }));
                if (!centralLog.delivered && routeGuildId) {
                    const logChannel =
                        await fetchMarketplaceLogChannel(routeGuildId);
                    if (logChannel?.isTextBased()) {
                        await logChannel
                            .send({
                                components: logComponents,
                                flags: "IsComponentsV2",
                            })
                            .catch(() => null);
                    }
                }
            }

            // Notify integrations BEFORE the row disappears, the enqueue
            // re-reads the post, so firing after the delete drops the event.
            // Legacy Expired rows already fired it at soft-expiry.
            if (candidate.post_status === "Approved") {
                await import("@/services/ExternalBotIntegrationService")
                    .then(({ enqueueMarketplaceWebhookEvent }) =>
                        enqueueMarketplaceWebhookEvent({
                            eventType: "marketplace.post.removed",
                            postId: candidate.post_id,
                        })
                    )
                    .catch(() => null);
            }

            for (const raw of [
                candidate.post_thumbnail,
                candidate.premium_thumbnail,
            ]) {
                const owned = resolveOwnedMediaPath(raw, candidate.author_id);
                if (owned) {
                    imageCandidates.push({
                        postId: candidate.post_id,
                        authorId: candidate.author_id,
                        mediaPath: owned.mediaPath,
                        fileName: owned.fileName,
                    });
                }
            }

            // Hard delete: related records first (VinDB has no cascades),
            // then the post row, then the DM-dedupe nudges LAST, deleting
            // them any earlier would re-open the duplicate-DM crash window
            // they exist to close. An orphaned nudge row after a crash here
            // is harmless.
            await Prisma.marketplacePostDelivery.deleteMany({
                where: { postId: candidate.post_id },
            });
            await Prisma.postPaymentMethod.deleteMany({
                where: { postId: candidate.post_id },
            });
            await Prisma.marketplaceBookmark.deleteMany({
                where: { postId: candidate.post_id },
            });
            await Prisma.marketplaceHistoryEntry.deleteMany({
                where: { postId: candidate.post_id },
            });
            await Prisma.marketplaceSignal.deleteMany({
                where: { postId: candidate.post_id },
            });
            await Prisma.marketplaceMatchPreference.deleteMany({
                where: { postId: candidate.post_id },
            });
            await Prisma.marketplacePostComment.deleteMany({
                where: { postId: candidate.post_id },
            });
            await Prisma.marketplacePostReview.deleteMany({
                where: { postId: candidate.post_id },
            });
            await Prisma.assetReviewTicket.deleteMany({
                where: { postId: candidate.post_id },
            });
            await Prisma.marketplacePost.delete({
                where: { post_id: candidate.post_id },
            });
            await Prisma.marketplaceNudge.deleteMany({
                where: { postId: candidate.post_id },
            });
            removed += 1;
        } catch (error) {
            console.warn(
                `Failed to retire marketplace post ${candidate.post_id}:`,
                error
            );
        }
    }

    const imagesDeleted = await deleteRetiredPostImages(imageCandidates);

    return {
        scanned: candidates.length,
        removed,
        removedDeliveries,
        imagesDeleted,
        notificationsSent,
    };
};

export const clearMarketplaceReviewMessages = async (postId: string) => {
    if (!postId) return;
    if (!REVIEW_MESSAGE_DELETION_ENABLED) return;
    if (!container.client.isReady()) return;
    const isUnknownMessageError = (error: unknown) =>
        error instanceof DiscordAPIError &&
        error.code === RESTJSONErrorCodes.UnknownMessage;
    try {
        const entries = await Prisma.marketplaceHistoryEntry.findMany({
            where: {
                postId,
                action: "review_posted",
            },
            orderBy: { createdAt: "desc" },
            take: 50,
        });
        if (!entries.length) return;

        for (const entry of entries) {
            const metadata =
                entry.metadata && typeof entry.metadata === "object"
                    ? (entry.metadata as Record<string, unknown>)
                    : null;
            const channelId =
                typeof metadata?.channelId === "string"
                    ? metadata.channelId
                    : typeof metadata?.reviewChannelId === "string"
                      ? metadata.reviewChannelId
                      : null;
            const messageId =
                typeof metadata?.messageId === "string"
                    ? metadata.messageId
                    : typeof metadata?.reviewMessageId === "string"
                      ? metadata.reviewMessageId
                      : null;
            if (!channelId || !messageId) continue;

            try {
                const channel =
                    container.client.channels.cache.get(channelId) ??
                    (await container.client.channels.fetch(channelId));
                if (!channel || !channel.isTextBased()) continue;
                const message = await channel.messages.fetch(messageId).catch(() => null);
                if (message) {
                    await message.delete().catch((error) => {
                        if (isUnknownMessageError(error)) {
                            return;
                        }
                        throw error;
                    });
                }
            } catch (error) {
                if (isUnknownMessageError(error)) {
                    continue;
                }
                console.warn(
                    `Failed to delete review message ${messageId} in ${channelId}:`,
                    error
                );
            }
        }
    } catch (error) {
        console.error("Failed to clear marketplace review messages:", error);
    }
};

export const unpublishMarketplacePostNetwork = async (post: {
    post_id: string;
    post_message_id?: string | null;
    post_category?: string | null;
    post_role?: string | null;
    sourceGuildId?: string | null;
    guildId?: string | null;
}) => {
    const deliveries = await Prisma.marketplacePostDelivery.findMany({
        where: { postId: post.post_id },
    });
    let removedCount = 0;

    if (container.client.isReady()) {
        for (const delivery of deliveries) {
            try {
                const channel =
                    container.client.channels.cache.get(delivery.channelId) ??
                    (await container.client.channels.fetch(delivery.channelId));
                if (!channel?.isTextBased()) continue;
                const message = await channel.messages
                    .fetch(delivery.messageId)
                    .catch(() => null);
                if (message) {
                    await message.delete().catch(() => null);
                    removedCount += 1;
                }
            } catch (error) {
                console.warn(
                    `Failed to unpublish marketplace delivery ${delivery.messageId}:`,
                    error
                );
            }
        }

        const routeGuildId =
            post.sourceGuildId ?? post.guildId ?? deliveries[0]?.guildId ?? null;
        if (
            post.post_message_id &&
            post.post_category &&
            post.post_role &&
            routeGuildId
        ) {
            try {
                const channel = await fetchMarketplaceChannel(
                    routeGuildId,
                    post.post_category,
                    post.post_role
                );
                const message = await channel?.messages
                    .fetch(post.post_message_id)
                    .catch(() => null);
                if (message) {
                    await message.delete().catch(() => null);
                    removedCount += 1;
                }
            } catch (error) {
                console.warn(
                    `Failed to unpublish legacy marketplace message ${post.post_message_id}:`,
                    error
                );
            }
        }
    }

    await Prisma.marketplacePostDelivery.deleteMany({
        where: { postId: post.post_id },
    });
    return removedCount;
};

export const loadDraftFromPost = async (
    sourcePostId: string,
    userId: string,
    guildId: string
) => {
    if (isHiddenGuildId(guildId)) {
        throw new Error("This guild is not available for marketplace drafts.");
    }
    const sourcePost = await Prisma.marketplacePost.findUnique({
        where: { post_id: sourcePostId },
    });
    if (!sourcePost || isHiddenGuildScopedRecord(sourcePost)) {
        throw new Error("Source marketplace post not found.");
    }
    if (sourcePost.author_id !== userId) {
        throw new Error("You can only repost your own marketplace listings.");
    }

    const draft = await FillPost(userId, guildId);

    await Prisma.marketplacePost.update({
        where: { post_id: draft.post_id },
        data: {
            post_status: "Draft",
            post_title: sourcePost.post_title,
            post_description: sourcePost.post_description,
            post_thumbnail: sourcePost.post_thumbnail,
            portfolioUrl: sourcePost.portfolioUrl,
            post_category: sourcePost.post_category,
            post_role: sourcePost.post_role,
            payment_method: sourcePost.payment_method,
            payment_usd: sourcePost.payment_usd,
            payment_robux: sourcePost.payment_robux,
            payment_percentage: sourcePost.payment_percentage,
            premium_colour: sourcePost.premium_colour,
            premium_thumbnail: sourcePost.premium_thumbnail,
            attachedPortfolioId: sourcePost.attachedPortfolioId,
            decorationId: sourcePost.decorationId,
            reject_reason: null,
            reported_reason: null,
            reviewFeedback: null,
            reviewedAt: null,
            revisionReminderSentAt: null,
            post_message_url: null,
            post_message_id: null,
            guildId,
            sourceGuildId: sourcePost.sourceGuildId ?? sourcePost.guildId ?? guildId,
            origin: sourcePost.origin ?? "Discord",
        },
    });

    await recordMarketplaceHistory(userId, sourcePostId, "repost_draft", {
        draftId: draft.post_id,
    });

    return Prisma.marketplacePost.findUnique({
        where: { post_id: draft.post_id },
    });
};

export const sweepMarketplaceRevisionDeadlines = async () => {
    const now = new Date();
    const revisionPosts = await Prisma.marketplacePost.findMany({
        where: {
            post_status: "RevisionsRequired",
            reviewedAt: { not: null },
        },
        select: {
            post_id: true,
            post_title: true,
            author_id: true,
            guildId: true,
            sourceGuildId: true,
            reviewFeedback: true,
            reviewedAt: true,
            revisionReminderSentAt: true,
        },
    });

    let remindersSent = 0;
    let autoRejected = 0;

    for (const post of revisionPosts) {
        const reviewedAt = post.reviewedAt;
        if (!reviewedAt) continue;

        const elapsedMs = now.getTime() - reviewedAt.getTime();
        const routeGuildId = post.sourceGuildId ?? post.guildId ?? null;
        const feedback =
            post.reviewFeedback?.trim() ||
            "Requested revisions were not completed before the deadline.";

        if (elapsedMs >= MARKETPLACE_REVISION_TIMEOUT_MS) {
            const rejected = await Prisma.marketplacePost.updateMany({
                where: {
                    post_id: post.post_id,
                    post_status: "RevisionsRequired",
                },
                data: {
                    post_status: "Rejected",
                    reject_reason: feedback,
                    reviewFeedback: feedback,
                    reviewedAt: now,
                },
            });
            if (!rejected.count) {
                continue;
            }

            autoRejected += 1;
            await recordMarketplaceHistory(
                post.author_id,
                post.post_id,
                "revision_auto_rejected",
                {
                    reason: feedback,
                }
            );
            await clearMarketplaceReviewMessages(post.post_id);

            await sendUserDirectMessage({
                userId: post.author_id,
                embed: buildStandardDmEmbed({
                    title: "Marketplace Listing Rejected",
                    colour: Colours.Red.Candy_Apple,
                    lines: [
                        `Your marketplace listing **${
                            post.post_title ?? "Untitled"
                        }** was automatically rejected after the revision window expired.`,
                        `Revision reason: ${feedback}`,
                        "Submit a fresh listing if you still want to publish it.",
                    ],
                    footer: [`Post ID: ${post.post_id}`],
                }),
            }).catch(() => null);

            const preview = await GeneratePostPreview(post.post_id, {
                hasButtons: false,
            }).catch(() => null);
            const logEmbed = GenerateLogEmbed({
                title: "POST AUTO-REJECTED",
                colourOverride: Colours.Red.Candy_Apple,
                additionalFields: [
                    {
                        name: "AUTO-REJECT REASON",
                        value: feedback,
                    },
                    {
                        name: "POST ID",
                        value: post.post_id,
                    },
                ],
            });
            const centralLog = await sendStaffLog(
                "marketplace",
                {
                    components: preview ? [logEmbed, preview] : [logEmbed],
                    flags: "IsComponentsV2",
                },
                { sourceGuildId: routeGuildId }
            );
            if (!centralLog.delivered && routeGuildId) {
                const logChannel = await fetchMarketplaceLogChannel(routeGuildId);
                if (logChannel?.isTextBased()) {
                    await logChannel
                        .send({
                            components: preview ? [logEmbed, preview] : [logEmbed],
                            flags: "IsComponentsV2",
                        })
                        .catch(() => null);
                }
            }
            continue;
        }

        if (
            !post.revisionReminderSentAt &&
            elapsedMs >= MARKETPLACE_REVISION_REMINDER_MS
        ) {
            const reminded = await Prisma.marketplacePost.updateMany({
                where: {
                    post_id: post.post_id,
                    post_status: "RevisionsRequired",
                    revisionReminderSentAt: null,
                },
                data: {
                    revisionReminderSentAt: now,
                },
            });
            if (!reminded.count) {
                continue;
            }

            remindersSent += 1;
            await recordMarketplaceHistory(
                post.author_id,
                post.post_id,
                "revision_reminder_sent",
                {
                    reason: feedback,
                }
            );

            await sendUserDirectMessage({
                userId: post.author_id,
                embed: buildStandardDmEmbed({
                    title: "Marketplace Revisions Reminder",
                    colour: Colours.Orange.Aerospace,
                    lines: [
                        `Your marketplace listing **${
                            post.post_title ?? "Untitled"
                        }** still needs the requested revisions.`,
                        `Staff note: ${feedback}`,
                        "If it is not resubmitted within 24 hours of the review request, it will be rejected automatically.",
                    ],
                    footer: [`Post ID: ${post.post_id}`],
                }),
                components: [
                    {
                        type: 1,
                        components: [
                            {
                                type: 2,
                                style: 5,
                                label: "Open Listing Builder",
                                url: buildMarketplaceBuilderUrl(post.post_id),
                            },
                        ],
                    },
                ],
            }).catch(() => null);
        }
    }

    return {
        scanned: revisionPosts.length,
        remindersSent,
        autoRejected,
    };
};
