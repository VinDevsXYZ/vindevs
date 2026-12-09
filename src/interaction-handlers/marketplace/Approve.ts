import Colours from "@utils/Colours";

/* Dependencies */
import { Prisma } from "@utils/prisma";
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ButtonInteraction,
    EmbedBuilder,
    DiscordAPIError,
    RESTJSONErrorCodes,
} from "discord.js";

/* Functions */
import GeneratePostPreview from "@services/MarketplaceService/functions/Posts/GeneratePublicPreview";
import GenerateLogEmbed from "@services/MarketplaceService/functions/Posts/GenerateLogEmbed";
import {
    FetchPost,
    fetchMarketplaceLogChannel,
    publishMarketplacePostNetwork,
    clearMarketplaceReviewMessages,
} from "@services/MarketplaceService/functions/PostManager";
import { resolveSkillRoleKey } from "@/services/SkillRoleService";
import { recordMarketplaceHistory } from "@/services/MarketplaceService/userData";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { canReviewMarketplaceListing } from "@/services/MarketplaceService/utils/reviewAccess";
import Configuration from "@/Configuration";

const buildMarketplacePostUrl = (postId: string) =>
    `${Configuration.webApp.baseUrl.replace(/\/+$/, "")}/marketplace?post=${encodeURIComponent(postId)}`;

export class ButtonHandler extends InteractionHandler {
    // Create Constructor
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    // Interaction ID Check
    public override parse(interaction: ButtonInteraction) {
        if (!interaction.customId.startsWith("MARKETPLACE_POST_APPROVE"))
            return this.none();

        return this.some();
    }

    // Interaction Run
    public async run(interaction: ButtonInteraction) {
        try {
            await interaction.deferUpdate();
        } catch (error) {
            if (
                error instanceof DiscordAPIError &&
                error.code === RESTJSONErrorCodes.UnknownInteraction
            ) {
                return;
            }
            throw error;
        }

        const safeFollowUp = async (
            payload: Parameters<ButtonInteraction["followUp"]>[0]
        ) => {
            try {
                await interaction.followUp(payload);
                return true;
            } catch (error) {
                if (
                    error instanceof DiscordAPIError &&
                    (error.code === RESTJSONErrorCodes.UnknownInteraction ||
                        error.code ===
                            RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged)
                ) {
                    return false;
                }
                throw error;
            }
        };

        const safeDeleteReply = async () => {
            try {
                await interaction.deleteReply();
                return true;
            } catch (error) {
                if (
                    error instanceof DiscordAPIError &&
                    (error.code === RESTJSONErrorCodes.UnknownInteraction ||
                        error.code ===
                            RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged ||
                        error.code === RESTJSONErrorCodes.UnknownMessage)
                ) {
                    return false;
                }
                throw error;
            }
        };

        // Variables
        const postId = interaction.customId.split("_")[3];
        if (!postId) return;

        // Fetch Post
        const fetchPost = await FetchPost(postId);
        if (!fetchPost || !fetchPost.post_category || !fetchPost.post_role) {
            return;
        }
        if (fetchPost.post_status !== "Pending") {
            await safeFollowUp({
                content:
                    fetchPost.post_status === "Approved"
                        ? "This listing was already approved."
                        : "This listing is no longer pending review.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const attachedPortfolio = await Prisma.portfolio.findFirst({
            where: {
                discordId: fetchPost.author_id,
                autoAttach: true,
                status: "Approved",
                isPublic: true,
            },
            select: {
                id: true,
            },
        });

        const interactionGuildId = interaction.guildId ?? interaction.guild?.id ?? null;
        const routeGuildId =
            fetchPost.sourceGuildId ?? fetchPost.guildId ?? interactionGuildId ?? null;
        const permissionGuildId = interactionGuildId ?? routeGuildId ?? null;
        if (!permissionGuildId) {
            throw new Error("Missing guild context for marketplace approval.");
        }

        const memberRoles =
            interaction.member && "roles" in interaction.member
                ? Array.isArray(interaction.member.roles)
                    ? interaction.member.roles
                    : interaction.member.roles.cache.map((role) => role.id)
                : [];
        const canReview = await canReviewMarketplaceListing(interaction.user.id, {
            interactionGuildId: permissionGuildId,
            routeGuildId,
            memberRoleIds: memberRoles,
        });
        if (!canReview) {
            await safeFollowUp({
                content: "Only Marketplace staff can approve listings.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const normalizedRole = fetchPost.post_role
            ? resolveSkillRoleKey(fetchPost.post_role)
            : "";

        let deliveries;
        try {
            deliveries = await publishMarketplacePostNetwork({
                post: fetchPost,
                category: fetchPost.post_category,
                role: normalizedRole || fetchPost.post_role,
            });
        } catch (error) {
            console.error("Failed to deliver marketplace approval:", error);
            await safeFollowUp({
                content:
                    "Marketplace delivery failed because the category or role is not fully configured. Please update the network setup before approving.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const primaryDelivery =
            deliveries.find((delivery) => delivery.guildId === routeGuildId) ??
            deliveries.find((delivery) => delivery.guildId === permissionGuildId) ??
            deliveries[0] ??
            null;
        const approvalUrl =
            primaryDelivery?.url ??
            fetchPost.post_message_url ??
            buildMarketplacePostUrl(fetchPost.post_id);

        // Message User
        const userToMessage = interaction.client.users.cache.find(
            (u) => u.id === fetchPost.author_id
        );

        // Update Post
        await Prisma.marketplacePost.update({
            where: {
                post_id: postId,
            },
            data: {
                post_status: "Approved",
                reviewer_id: interaction.user.id,
                reviewFeedback: null,
                reviewedAt: new Date(),
                revisionReminderSentAt: null,
                reject_reason: null,

                post_message_url: approvalUrl,
                post_message_id:
                    primaryDelivery?.messageId ?? fetchPost.post_message_id ?? null,
                guildId: routeGuildId ?? fetchPost.guildId ?? null,
                sourceGuildId: fetchPost.sourceGuildId ?? routeGuildId ?? null,
                post_role: normalizedRole || fetchPost.post_role,
                crossposted: deliveries.length > 1,
                attachedPortfolioId:
                    attachedPortfolio?.id ?? fetchPost.attachedPortfolioId ?? null,
            },
        });

        await recordMarketplaceHistory(fetchPost.author_id, postId, "approved", {
            reviewerId: interaction.user.id,
            deliveries: deliveries.map((delivery) => ({
                guildId: delivery.guildId,
                channelId: delivery.channelId,
                url: delivery.url,
                isNew: delivery.isNew,
            })),
        });

        const approvalEmbed = new EmbedBuilder()
            .setTitle("Marketplace Post Approved")
            .setColor(Colours.Green.Chartreuse)
            .setDescription(
                [
                    `Your Marketplace Post; \`${fetchPost.post_title}\` has been approved.`,
                    "",
                    `**Approved By**: ${interaction.user}`,
                    `**Post Link**: ${approvalUrl}`,
                    deliveries.length
                        ? null
                        : "Discord marketplace delivery is not configured yet, so the listing is available on the website only.",
                ].join("\n")
            )
            .setFooter({
                text: `Post ID: ${fetchPost.post_id}`,
            })
            .setTimestamp();

        if (userToMessage) {
            try {
                userToMessage.send({
                    embeds: [approvalEmbed],
                });
            } catch (e) {
                console.log("Failed to send update.");
            }
        }

        // Log Approval
        const deliveredList = deliveries
            .map(
                (delivery) =>
                    `- ${delivery.guildName} (<#${delivery.channelId}>)`
            )
            .join("\n")
            .slice(0, 1000);

        const logEmbed = GenerateLogEmbed({
            title: "POST APPROVED",
            colourOverride: Colours.Green.Chartreuse,
            additionalFields: [
                {
                    name: "APPROVED BY",
                    value: `${interaction.user.username} (${interaction.user.id})`,
                },
                {
                    name: "POST CATEGORY",
                    value: fetchPost.post_category!.toUpperCase(),
                },
                {
                    name: "POST ROLE",
                    value: fetchPost.post_role,
                },
                {
                    name: "POST URL",
                    value: approvalUrl,
                },
                {
                    name: "DELIVERED TO",
                    value: deliveredList || "No delivery channels configured.",
                },
            ],
        });

        const cleanPreview = await GeneratePostPreview(fetchPost.post_id, {
            hasButtons: false,
        });
        const centralLog = await sendStaffLog(
            "marketplace",
            {
                components: cleanPreview ? [logEmbed, cleanPreview] : [logEmbed],
                flags: "IsComponentsV2",
            },
            { sourceGuildId: routeGuildId ?? permissionGuildId }
        );
        if (!centralLog.delivered) {
            const logChannel =
                (routeGuildId
                    ? await fetchMarketplaceLogChannel(routeGuildId)
                    : null) ??
                (permissionGuildId && permissionGuildId !== routeGuildId
                    ? await fetchMarketplaceLogChannel(permissionGuildId)
                    : null);
            if (logChannel?.isTextBased()) {
                logChannel.send({
                    components: cleanPreview ? [logEmbed, cleanPreview] : [logEmbed],
                    flags: "IsComponentsV2",
                });
            }
        }

        if (!deliveries.length) {
            await safeFollowUp({
                content:
                    "Listing approved. No Discord marketplace delivery channel is configured for this category/role, so it is visible on the website only.",
                flags: ["Ephemeral"],
            });
        }

        await clearMarketplaceReviewMessages(postId);
        if (interaction.message) {
            try {
                await interaction.message.delete();
            } catch (error) {
                if (
                    error instanceof DiscordAPIError &&
                    error.code === RESTJSONErrorCodes.UnknownMessage
                ) {
                    // Message was already deleted by a concurrent moderation action.
                } else {
                    console.warn("Failed to delete approval message:", error);
                }
            }
        }

        // Return Edits
        await safeDeleteReply();
        return;
    }
}
