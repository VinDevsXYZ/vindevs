import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { Prisma } from "@/utils/prisma";
import { sanitizeOptionalText } from "@/utils/textFilter";
import { container } from "@sapphire/framework";
import Colours from "@utils/Colours";
import GeneratePostPreview from "@/services/MarketplaceService/functions/Posts/GeneratePublicPreview";
import GenerateLogEmbed from "@/services/MarketplaceService/functions/Posts/GenerateLogEmbed";
import {
    clearMarketplaceReviewMessages,
    fetchMarketplaceChannel,
    fetchMarketplaceLogChannel,
} from "@/services/MarketplaceService/functions/PostManager";
import { recordMarketplaceHistory } from "@/services/MarketplaceService/userData";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { isHiddenGuildScopedRecord } from "@/services/GuildVisibilityService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const access = await resolveStaffAccessSnapshot(session.user.id);
    const isAuthorized = isSuperuser || hasDepartment(access, "marketplace");
    if (!isAuthorized) {
        return res.status(403).json({
            success: false,
            error: "Marketplace staff access required.",
        });
    }

    const postId = req.params.id;
    if (!postId) {
        return res.status(400).json({
            success: false,
            error: "Missing post id.",
        });
    }

    const reason = sanitizeOptionalText(
        typeof req.body?.reason === "string" ? req.body.reason : null
    );
    if (!reason) {
        return res.status(400).json({
            success: false,
            error: "Removal reason is required.",
        });
    }

    const post = await Prisma.marketplacePost.findUnique({
        where: { post_id: postId },
    });
    if (!post || isHiddenGuildScopedRecord(post)) {
        return res.status(404).json({
            success: false,
            error: "Marketplace post not found.",
        });
    }

    const deliveries = await Prisma.marketplacePostDelivery.findMany({
        where: { postId },
    });

    let removedCount = 0;
    for (const delivery of deliveries) {
        try {
            const channel =
                container.client.channels.cache.get(delivery.channelId) ??
                (await container.client.channels.fetch(delivery.channelId));
            if (!channel || !channel.isTextBased()) continue;
            const message = await channel.messages
                .fetch(delivery.messageId)
                .catch(() => null);
            if (message) {
                await message.delete();
                removedCount += 1;
            }
        } catch (error) {
            console.warn(
                `Failed to remove marketplace delivery ${delivery.messageId}:`,
                error
            );
        }
    }

    const routeGuildId =
        post.sourceGuildId ?? post.guildId ?? deliveries[0]?.guildId ?? null;
    if (post.post_message_id && post.post_category && post.post_role && routeGuildId) {
        try {
            const channel = await fetchMarketplaceChannel(
                routeGuildId,
                post.post_category,
                post.post_role
            );
            if (channel) {
                const message = await channel.messages
                    .fetch(post.post_message_id)
                    .catch(() => null);
                if (message) {
                    await message.delete();
                    removedCount += 1;
                }
            }
        } catch (error) {
            console.warn("Failed to remove legacy post message:", error);
        }
    }

    await clearMarketplaceReviewMessages(postId);
    await Prisma.marketplacePostDelivery.deleteMany({
        where: { postId },
    });

    await Prisma.marketplacePost.update({
        where: { post_id: postId },
        data: {
            post_status: "Rejected",
            reviewer_id: session.user.id,
            reject_reason: reason,
            reviewFeedback: reason,
            reviewedAt: new Date(),
            revisionReminderSentAt: null,
            post_message_id: null,
            post_message_url: null,
        },
    });

    try {
        await recordMarketplaceHistory(post.author_id, postId, "removed", {
            reviewerId: session.user.id,
            reason,
        });
    } catch (error) {
        console.error("Failed to record marketplace removal history:", error);
    }

    const logEmbed = GenerateLogEmbed({
        title: "POST REMOVED",
        colourOverride: Colours.Orange.Aerospace,
        additionalFields: [
            {
                name: "REMOVED BY",
                value: `${session.user.username} (${session.user.id})`,
            },
            {
                name: "REMOVAL REASON",
                value: reason,
            },
            {
                name: "POST CATEGORY",
                value: post.post_category ? post.post_category.toUpperCase() : "UNKNOWN",
            },
            {
                name: "POST ROLE",
                value: post.post_role ?? "—",
            },
        ],
    });
    const preview = await GeneratePostPreview(postId, {
        hasButtons: false,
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
            await logChannel.send({
                components: preview ? [logEmbed, preview] : [logEmbed],
                flags: "IsComponentsV2",
            });
        }
    }

    return res.json({
        success: true,
        removedCount,
    });
}
