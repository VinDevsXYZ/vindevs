import Colours from "@utils/Colours";
import { Prisma } from "@utils/prisma";

/* Dependencies */
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ModalSubmitInteraction,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    EmbedBuilder,
    DiscordAPIError,
    RESTJSONErrorCodes,
    TextDisplayBuilder,
} from "discord.js";

/* Functions */
import GeneratePostPreview from "@services/MarketplaceService/functions/Posts/GeneratePublicPreview";
import GenerateLogEmbed from "@services/MarketplaceService/functions/Posts/GenerateLogEmbed";
import {
    FetchPost,
    fetchMarketplaceLogChannel,
    clearMarketplaceReviewMessages,
} from "@services/MarketplaceService/functions/PostManager";
import { recordMarketplaceHistory } from "@/services/MarketplaceService/userData";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { canReviewMarketplaceListing } from "@/services/MarketplaceService/utils/reviewAccess";
import { getAllGuilds } from "@/services/GuildService";
import { resolveReviewChannelId } from "@/services/MarketplaceService/config";
import { container } from "@sapphire/framework";
import { sanitizeUserText } from "@/utils/textFilter";

export class ModalHandler extends InteractionHandler {
    // Create Constructor
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.ModalSubmit,
        });
    }

    // Interaction ID Check
    public override parse(interaction: ModalSubmitInteraction) {
        if (!interaction.customId.startsWith("MARKETPLACE_POST_REJECT"))
            return this.none();

        return this.some();
    }

    // Interaction Run
    public async run(interaction: ModalSubmitInteraction) {
        const shouldIgnoreDeleteError = (error: unknown) =>
            error instanceof DiscordAPIError &&
            (error.code === RESTJSONErrorCodes.UnknownInteraction ||
                error.code ===
                    RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged ||
                error.code === RESTJSONErrorCodes.UnknownMessage);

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
            payload: Parameters<ModalSubmitInteraction["followUp"]>[0]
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
                if (shouldIgnoreDeleteError(error)) {
                    return false;
                }
                throw error;
            }
        };

        // Variables
        const postId = interaction.customId.split("_")[3];
        const rejectionReason = interaction.fields.getTextInputValue("reason");
        if (!postId || !rejectionReason) return;

        // Fetch Post
        const fetchPost = await FetchPost(postId);
        if (!fetchPost) return;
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

        const permissionGuildId =
            interaction.guildId ?? interaction.guild?.id ?? fetchPost.guildId ?? null;
        const routeGuildId =
            fetchPost.sourceGuildId ?? fetchPost.guildId ?? permissionGuildId ?? null;
        if (!permissionGuildId) {
            await safeFollowUp({
                content:
                    "Unable to determine guild context for this marketplace post.",
                flags: ["Ephemeral"],
            });
            return;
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
                content: "Only Marketplace staff can reject listings.",
                flags: ["Ephemeral"],
            });
            return;
        }

        // Update Post
        await Prisma.marketplacePost.update({
            where: {
                post_id: postId,
            },
            data: {
                post_status: "Rejected",
                reviewer_id: interaction.user.id,
                reject_reason: rejectionReason,
                reviewFeedback: rejectionReason,
                reviewedAt: new Date(),
                revisionReminderSentAt: null,
                guildId: routeGuildId ?? fetchPost.guildId ?? null,
            },
        });

        await recordMarketplaceHistory(fetchPost.author_id, postId, "rejected", {
            reviewerId: interaction.user.id,
            reason: rejectionReason,
        });

        // Generate Post Preview
        const cleanPreview = await GeneratePostPreview(fetchPost.post_id, {
            hasButtons: false,
        });
        if (!cleanPreview) {
            await safeFollowUp({
                content:
                    "We couldn't build the rejection preview. The post was still updated.",
                flags: ["Ephemeral"],
            });
            return;
        }

        // Message User
        const userToMessage = interaction.client.users.cache.find(
            (u) => u.id === fetchPost.author_id
        );

        const rejectionEmbed = new EmbedBuilder()
            .setTitle("Marketplace Post Rejected")
            .setColor(Colours.Red.Candy_Apple)
            .setDescription(
                [
                    `Your Marketplace Post; \`${fetchPost.post_title}\` has been rejected.`,
                    "",
                    `**Rejected By**: ${interaction.user}`,
                    `**Reason**: ${rejectionReason}`,
                ].join("\n")
            )
            .setFooter({
                text: `Post ID: ${fetchPost.post_id}`,
            })
            .setTimestamp();

        if (userToMessage) {
            try {
                userToMessage.send({
                    embeds: [rejectionEmbed],
                });
            } catch (e) {
                console.log("Failed to send update.");
            }
        }

        // Log Rejection
        const logEmbed = GenerateLogEmbed({
            title: "POST REJECTED",
            colourOverride: Colours.Red.Candy_Apple,
            additionalFields: [
                {
                    name: "REJECTED BY",
                    value: `${interaction.user.username} (${interaction.user.id})`,
                },
                {
                    name: "REJECTION REASON",
                    value: rejectionReason,
                },
                {
                    name: "POST CATEGORY",
                    value: fetchPost.post_category!.toUpperCase(),
                },
                {
                    name: "POST ROLE",
                    value: fetchPost.post_role!,
                },
            ],
        });

        const centralLog = await sendStaffLog(
            "marketplace",
            {
                components: [logEmbed, cleanPreview],
                flags: "IsComponentsV2",
            },
            { sourceGuildId: routeGuildId ?? permissionGuildId }
        );
        if (!centralLog.delivered) {
            const logChannel = await fetchMarketplaceLogChannel(permissionGuildId);
            if (logChannel?.isTextBased()) {
                try {
                    await logChannel.send({
                        components: [logEmbed, cleanPreview],
                        flags: "IsComponentsV2",
                    });
                } catch (error) {
                    console.error("Failed to log marketplace rejection:", error);
                }
            }
        }

        // Notify other review guilds
        try {
            const reviewTargets = (await getAllGuilds()).filter((guild) => {
                if (guild.id === permissionGuildId) return false;
                if (!guild.marketplaceConfig?.reviewChannelId) return false;
                return container.client.guilds.cache.has(guild.id);
            });

            const notice = new ContainerBuilder().setAccentColor(
                Colours.Red.Candy_Apple
            );

            const safeTitle = sanitizeUserText(
                fetchPost.post_title ?? "Untitled"
            );
            const noticeBody = new TextDisplayBuilder().setContent(
                [
                    "# Marketplace Listing Rejected",
                    `**Title:** ${safeTitle}`,
                    `**Post ID:** ${fetchPost.post_id}`,
                    `**Rejected By:** <@${interaction.user.id}>`,
                    `**Reason:** ${sanitizeUserText(rejectionReason)}`,
                    fetchPost.sourceGuildId
                        ? `**Source Guild:** ${fetchPost.sourceGuildId}`
                        : null,
                    "-# This listing was rejected in another guild review channel.",
                ]
                    .filter(Boolean)
                    .join("\n")
            );

            const reconsiderButton = new ButtonBuilder()
                .setCustomId(`MARKETPLACE_POST_RECONSIDER_${fetchPost.post_id}`)
                .setLabel("Reconsider")
                .setStyle(ButtonStyle.Secondary);

            const actions = new ActionRowBuilder<ButtonBuilder>().addComponents(
                reconsiderButton
            );

            notice.addTextDisplayComponents(noticeBody).addActionRowComponents(actions);

            for (const guild of reviewTargets) {
                const reviewChannelId = await resolveReviewChannelId(guild.id);
                if (!reviewChannelId) continue;
                const reviewChannel =
                    container.client.channels.cache.get(reviewChannelId) ??
                    (await container.client.channels.fetch(reviewChannelId));
                if (
                    !reviewChannel ||
                    !reviewChannel.isTextBased() ||
                    !("send" in reviewChannel) ||
                    typeof reviewChannel.send !== "function"
                ) {
                    continue;
                }
                await reviewChannel.send({
                    components: [notice],
                    flags: "IsComponentsV2",
                });
            }
        } catch (error) {
            console.error("Failed to broadcast marketplace rejection:", error);
        }

        await clearMarketplaceReviewMessages(postId);
        if (interaction.message) {
            try {
                await interaction.message.delete();
            } catch (error) {
                if (!shouldIgnoreDeleteError(error)) {
                    console.warn("Failed to delete review message:", error);
                }
            }
        }

        // Return Edits
        await safeDeleteReply();
    }
}
