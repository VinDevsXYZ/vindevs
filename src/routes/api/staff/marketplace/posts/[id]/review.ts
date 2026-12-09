import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { Prisma } from "@/utils/prisma";
import { FetchPost } from "@/services/MarketplaceService/functions/PostManager";
import {
    clearMarketplaceReviewMessages,
    fetchMarketplaceLogChannel,
    publishMarketplacePostNetwork,
} from "@/services/MarketplaceService/functions/PostManager";
import { resolveSkillRoleKey } from "@/services/SkillRoleService";
import { recordMarketplaceHistory } from "@/services/MarketplaceService/userData";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import {
    buildStandardDmEmbed,
    sendUserDirectMessage,
} from "@/services/MessagingService";
import GeneratePostPreview from "@/services/MarketplaceService/functions/Posts/GeneratePublicPreview";
import GenerateLogEmbed from "@/services/MarketplaceService/functions/Posts/GenerateLogEmbed";
import Configuration from "@/Configuration";
import Colours from "@utils/Colours";
import { resolveMarketplaceStatus } from "@/services/MarketplaceStatusService";

const REVIEW_ACTIONS = ["approve", "request_revisions", "reject"] as const;
type ReviewAction = (typeof REVIEW_ACTIONS)[number];

const normalizeAction = (value: unknown): ReviewAction | null => {
    if (typeof value !== "string") return null;
    const normalized = value.trim().toLowerCase();
    return REVIEW_ACTIONS.find((action) => action === normalized) ?? null;
};

const buildMarketplaceBuilderUrl = (postId: string) =>
    `${Configuration.webApp.baseUrl.replace(/\/+$/, "")}/marketplace/create?post=${encodeURIComponent(
        postId
    )}`;

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const action = normalizeAction(req.body?.action);
    if (!action) {
        return res.status(400).json({
            success: false,
            error: "Unsupported review action.",
        });
    }

    const note =
        typeof req.body?.note === "string"
            ? req.body.note.trim().slice(0, 750)
            : "";
    if (action !== "approve" && note.length < 4) {
        return res.status(400).json({
            success: false,
            error: "A staff note is required for this review action.",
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
            error: "Marketplace post id is required.",
        });
    }

    const post = await FetchPost(postId);
    if (!post || !post.post_category || !post.post_role) {
        return res.status(404).json({
            success: false,
            error: "Marketplace post not found.",
        });
    }

    const routeGuildId = post.sourceGuildId ?? post.guildId ?? null;
    const cleanPreview = await GeneratePostPreview(post.post_id, {
        hasButtons: false,
    }).catch(() => null);

    if (action === "approve") {
        if (post.post_status === "Approved") {
            return res.json({
                success: true,
                status: "Approved",
                overallStatus: resolveMarketplaceStatus("Approved"),
                duplicate: true,
            });
        }
        if (post.post_status !== "Pending") {
            return res.status(400).json({
                success: false,
                error: "Only pending marketplace posts can be approved.",
            });
        }

        const attachedPortfolio = await Prisma.portfolio.findFirst({
            where: {
                discordId: post.author_id,
                autoAttach: true,
                status: "Approved",
                isPublic: true,
            },
            select: { id: true },
        });

        const normalizedRole = resolveSkillRoleKey(post.post_role) || post.post_role;
        const deliveries = await publishMarketplacePostNetwork({
            post,
            category: post.post_category,
            role: normalizedRole,
        });
        if (!deliveries.length) {
            return res.status(400).json({
                success: false,
                error:
                    "No delivery channels are configured for this listing's category and role.",
            });
        }

        const primaryDelivery =
            deliveries.find((delivery) => delivery.guildId === routeGuildId) ??
            deliveries[0];

        await Prisma.marketplacePost.update({
            where: { post_id: postId },
            data: {
                post_status: "Approved",
                reviewer_id: session.user.id,
                reviewFeedback: null,
                reviewedAt: new Date(),
                revisionReminderSentAt: null,
                reject_reason: null,
                post_message_url: primaryDelivery.url,
                post_message_id: primaryDelivery.messageId,
                guildId: routeGuildId ?? post.guildId ?? null,
                sourceGuildId: post.sourceGuildId ?? routeGuildId ?? null,
                post_role: normalizedRole,
                crossposted: deliveries.length > 1,
                attachedPortfolioId:
                    attachedPortfolio?.id ?? post.attachedPortfolioId ?? null,
            },
        });

        await recordMarketplaceHistory(post.author_id, postId, "approved", {
            reviewerId: session.user.id,
            source: "staff_web",
            deliveries: deliveries.map((delivery) => ({
                guildId: delivery.guildId,
                channelId: delivery.channelId,
                url: delivery.url,
                isNew: delivery.isNew,
            })),
        });

        await sendUserDirectMessage({
            userId: post.author_id,
            embed: buildStandardDmEmbed({
                title: "Marketplace Listing Approved",
                colour: Colours.Green.Chartreuse,
                lines: [
                    `Your marketplace listing **${
                        post.post_title ?? "Untitled"
                    }** is approved.`,
                    `Post link: ${primaryDelivery.url}`,
                ],
                footer: [`Post ID: ${post.post_id}`],
            }),
        }).catch(() => null);

        const logEmbed = GenerateLogEmbed({
            title: "POST APPROVED",
            colourOverride: Colours.Green.Chartreuse,
            additionalFields: [
                {
                    name: "APPROVED BY",
                    value: `${session.user.username} (${session.user.id})`,
                },
                {
                    name: "POST URL",
                    value: primaryDelivery.url,
                },
            ],
        });
        const centralLog = await sendStaffLog(
            "marketplace",
            {
                components: cleanPreview ? [logEmbed, cleanPreview] : [logEmbed],
                flags: "IsComponentsV2",
            },
            { sourceGuildId: routeGuildId }
        );
        if (!centralLog.delivered) {
            const logChannel = routeGuildId
                ? await fetchMarketplaceLogChannel(routeGuildId)
                : null;
            if (logChannel?.isTextBased()) {
                await logChannel
                    .send({
                        components: cleanPreview ? [logEmbed, cleanPreview] : [logEmbed],
                        flags: "IsComponentsV2",
                    })
                    .catch(() => null);
            }
        }

        await clearMarketplaceReviewMessages(postId);
        return res.json({
            success: true,
            status: "Approved",
            overallStatus: resolveMarketplaceStatus("Approved"),
        });
    }

    if (action === "request_revisions") {
        if (post.post_status === "RevisionsRequired" && post.reviewFeedback === note) {
            return res.json({
                success: true,
                status: "RevisionsRequired",
                overallStatus: resolveMarketplaceStatus("RevisionsRequired"),
                duplicate: true,
            });
        }
        if (post.post_status !== "Pending") {
            return res.status(400).json({
                success: false,
                error: "Only pending marketplace posts can be sent back for revisions.",
            });
        }

        const reviewedAt = new Date();
        const revisionDueAt = new Date(reviewedAt.getTime() + 24 * 60 * 60 * 1000);
        await Prisma.marketplacePost.update({
            where: { post_id: postId },
            data: {
                post_status: "RevisionsRequired",
                reviewer_id: session.user.id,
                reviewFeedback: note,
                reviewedAt,
                revisionReminderSentAt: null,
                reject_reason: null,
                guildId: routeGuildId ?? post.guildId ?? null,
                post_message_url: null,
                post_message_id: null,
                crossposted: false,
            },
        });

        await recordMarketplaceHistory(post.author_id, postId, "revisions_requested", {
            reviewerId: session.user.id,
            source: "staff_web",
            reason: note,
        });

        await sendUserDirectMessage({
            userId: post.author_id,
            embed: buildStandardDmEmbed({
                title: "Marketplace Listing Needs Revisions",
                colour: Colours.Orange.Aerospace,
                lines: [
                    `Your marketplace listing **${
                        post.post_title ?? "Untitled"
                    }** needs revisions before it can be approved.`,
                    `Staff note: ${note}`,
                    `Revision window: ${revisionDueAt.toLocaleString()}`,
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

        const logEmbed = GenerateLogEmbed({
            title: "REVISIONS REQUESTED",
            colourOverride: Colours.Orange.Aerospace,
            additionalFields: [
                {
                    name: "REVIEWED BY",
                    value: `${session.user.username} (${session.user.id})`,
                },
                {
                    name: "REVISION NOTE",
                    value: note,
                },
            ],
        });
        const centralLog = await sendStaffLog(
            "marketplace",
            {
                components: cleanPreview ? [logEmbed, cleanPreview] : [logEmbed],
                flags: "IsComponentsV2",
            },
            { sourceGuildId: routeGuildId }
        );
        if (!centralLog.delivered) {
            const logChannel = routeGuildId
                ? await fetchMarketplaceLogChannel(routeGuildId)
                : null;
            if (logChannel?.isTextBased()) {
                await logChannel
                    .send({
                        components: cleanPreview ? [logEmbed, cleanPreview] : [logEmbed],
                        flags: "IsComponentsV2",
                    })
                    .catch(() => null);
            }
        }

        await clearMarketplaceReviewMessages(postId);
        return res.json({
            success: true,
            status: "RevisionsRequired",
            overallStatus: resolveMarketplaceStatus("RevisionsRequired"),
        });
    }

    if (post.post_status === "Rejected" && post.reject_reason === note) {
        return res.json({
            success: true,
            status: "Rejected",
            overallStatus: resolveMarketplaceStatus("Rejected"),
            duplicate: true,
        });
    }
    if (post.post_status !== "Pending" && post.post_status !== "RevisionsRequired") {
        return res.status(400).json({
            success: false,
            error: "This marketplace post can no longer be rejected from review.",
        });
    }

    await Prisma.marketplacePost.update({
        where: { post_id: postId },
        data: {
            post_status: "Rejected",
            reviewer_id: session.user.id,
            reject_reason: note,
            reviewFeedback: note,
            reviewedAt: new Date(),
            revisionReminderSentAt: null,
            guildId: routeGuildId ?? post.guildId ?? null,
            post_message_url: null,
            post_message_id: null,
            crossposted: false,
        },
    });

    await recordMarketplaceHistory(post.author_id, postId, "rejected", {
        reviewerId: session.user.id,
        source: "staff_web",
        reason: note,
    });

    await sendUserDirectMessage({
        userId: post.author_id,
        embed: buildStandardDmEmbed({
            title: "Marketplace Listing Rejected",
            colour: Colours.Red.Candy_Apple,
            lines: [
                `Your marketplace listing **${post.post_title ?? "Untitled"}** was rejected.`,
                `Reason: ${note}`,
            ],
            footer: [`Post ID: ${post.post_id}`],
        }),
    }).catch(() => null);

    const logEmbed = GenerateLogEmbed({
        title: "POST REJECTED",
        colourOverride: Colours.Red.Candy_Apple,
        additionalFields: [
            {
                name: "REJECTED BY",
                value: `${session.user.username} (${session.user.id})`,
            },
            {
                name: "REJECTION REASON",
                value: note,
            },
        ],
    });
    const centralLog = await sendStaffLog(
        "marketplace",
        {
            components: cleanPreview ? [logEmbed, cleanPreview] : [logEmbed],
            flags: "IsComponentsV2",
        },
        { sourceGuildId: routeGuildId }
    );
    if (!centralLog.delivered) {
        const logChannel = routeGuildId
            ? await fetchMarketplaceLogChannel(routeGuildId)
            : null;
        if (logChannel?.isTextBased()) {
            await logChannel
                .send({
                    components: cleanPreview ? [logEmbed, cleanPreview] : [logEmbed],
                    flags: "IsComponentsV2",
                })
                .catch(() => null);
        }
    }

    await clearMarketplaceReviewMessages(postId);
    return res.json({
        success: true,
        status: "Rejected",
        overallStatus: resolveMarketplaceStatus("Rejected"),
    });
}
