import Colours from "@utils/Colours";
import { Prisma } from "@utils/prisma";

/* Dependencies */
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ModalSubmitInteraction,
    EmbedBuilder,
    DiscordAPIError,
    RESTJSONErrorCodes,
} from "discord.js";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";

/* Functions */
import GeneratePostPreview from "@services/MarketplaceService/functions/Posts/GeneratePublicPreview";
import GenerateLogEmbed from "@services/MarketplaceService/functions/Posts/GenerateLogEmbed";
import {
    FetchPost,
    fetchMarketplaceChannel,
    fetchMarketplaceLogChannel,
} from "@services/MarketplaceService/functions/PostManager";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";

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
        if (!interaction.customId.startsWith("MARKETPLACE_POST_REMOVE"))
            return this.none();

        return this.some();
    }

    // Interaction Run
    public async run(interaction: ModalSubmitInteraction) {
        await interaction.deferReply({
            flags: ["Ephemeral"],
        });

        // Variables
        const postId = interaction.customId.split("_")[3];
        const removalReason = interaction.fields.getTextInputValue("reason");
        if (!postId) return;

        // Fetch Post
        const fetchPost = await FetchPost(postId);
        if (!fetchPost || !fetchPost.post_category || !fetchPost.post_role) {
            return;
        }

        const permissionGuildId =
            interaction.guildId ?? interaction.guild?.id ?? fetchPost.guildId ?? null;
        const routeGuildId =
            fetchPost.sourceGuildId ?? fetchPost.guildId ?? permissionGuildId ?? null;
        if (!permissionGuildId) {
            return await interaction.editReply({
                content:
                    "Unable to resolve the guild for this marketplace post.",
            });
        }

        const memberRoles =
            interaction.member && "roles" in interaction.member
                ? Array.isArray(interaction.member.roles)
                    ? interaction.member.roles
                    : interaction.member.roles.cache.map((role) => role.id)
                : [];
        const access = await resolveStaffAccessSnapshot(interaction.user.id, {
            guildId: permissionGuildId,
            memberRoleIds: memberRoles,
        });
        if (!hasDepartment(access, "marketplace", { guildId: permissionGuildId })) {
            return await interaction.editReply({
                content: "Only Marketplace staff can remove listings.",
            });
        }

        // Generate Post Preview
        const cleanPreview = await GeneratePostPreview(fetchPost.post_id, {
            hasButtons: false,
        });
        if (!cleanPreview) return;

        const isUnknownMessageError = (error: unknown) =>
            error instanceof DiscordAPIError &&
            error.code === RESTJSONErrorCodes.UnknownMessage;

        const deliveryEntries = await Prisma.marketplacePostDelivery.findMany({
            where: {
                postId: fetchPost.post_id,
            },
        });

        let deletedCount = 0;
        let missingCount = 0;
        const failedTargets: Array<{
            guildId: string | null;
            channelId: string;
            messageId: string;
            reason: string;
        }> = [];

        const tryDeleteByChannelAndMessage = async (
            guildId: string | null,
            channelId: string,
            messageId: string
        ) => {
            try {
                const channel =
                    interaction.client.channels.cache.get(channelId) ??
                    (await interaction.client.channels.fetch(channelId).catch(() => null));
                if (!channel || !channel.isTextBased()) {
                    throw new Error("Channel not found or not text-based.");
                }

                const foundMessage = await channel.messages
                    .fetch(messageId)
                    .catch((error) => {
                        if (isUnknownMessageError(error)) return null;
                        throw error;
                    });

                if (!foundMessage) {
                    missingCount += 1;
                    return;
                }

                let removed = true;
                await foundMessage.delete().catch((error) => {
                    if (isUnknownMessageError(error)) {
                        removed = false;
                        return null;
                    }
                    throw error;
                });
                if (removed) {
                    deletedCount += 1;
                } else {
                    missingCount += 1;
                }
            } catch (error) {
                failedTargets.push({
                    guildId,
                    channelId,
                    messageId,
                    reason:
                        error instanceof Error ? error.message : String(error),
                });
            }
        };

        if (deliveryEntries.length) {
            for (const delivery of deliveryEntries) {
                await tryDeleteByChannelAndMessage(
                    delivery.guildId ?? null,
                    delivery.channelId,
                    delivery.messageId
                );
            }
        } else if (fetchPost.post_message_id) {
            try {
                const marketplaceChannel = await fetchMarketplaceChannel(
                    routeGuildId ?? permissionGuildId,
                    fetchPost.post_category,
                    fetchPost.post_role
                );
                if (!marketplaceChannel) {
                    throw new Error("Could not find marketplace channel.");
                }
                await tryDeleteByChannelAndMessage(
                    routeGuildId ?? permissionGuildId,
                    marketplaceChannel.id,
                    fetchPost.post_message_id
                );
            } catch (error) {
                failedTargets.push({
                    guildId: routeGuildId ?? permissionGuildId,
                    channelId: "unknown",
                    messageId: fetchPost.post_message_id,
                    reason:
                        error instanceof Error ? error.message : String(error),
                });
            }
        }

        if (
            deliveryEntries.length > 0 &&
            deletedCount === 0 &&
            missingCount === 0 &&
            failedTargets.length > 0
        ) {
            return await interaction.editReply({
                content:
                    "Failed to remove post from delivery channels. Please check bot permissions and try again.",
            });
        }

        // Update Post Entry
        await Prisma.$transaction(async (tx) => {
            await tx.marketplacePostDelivery.deleteMany({
                where: {
                    postId: postId,
                },
            });
            await tx.marketplacePost.update({
                where: {
                    post_id: postId,
                },
                data: {
                    post_status: "Rejected",
                    reviewer_id: interaction.user.id,

                    post_message_id: null,
                    post_message_url: null,
                    crossposted: false,

                    reject_reason: removalReason,
                },
            });
        });

        // Message Post Author
        const userToMessage = interaction.client.users.cache.find(
            (u) => u.id === fetchPost.author_id
        );

        const removalEmbed = new EmbedBuilder()
            .setTitle("Removed Post")
            .setColor(Colours.Red.Candy_Apple)
            .setDescription(
                [
                    `Your Marketplace Post; \`${fetchPost.post_title}\` has been removed.`,
                    "",
                    `**Removed By**: ${interaction.user}`,
                    `**Reason**: ${removalReason}`,
                ].join("\n")
            )
            .setFooter({
                text: `Post ID: ${fetchPost.post_id}`,
            })
            .setTimestamp();

        if (userToMessage) {
            try {
                userToMessage.send({
                    embeds: [removalEmbed],
                });
            } catch (e) {
                console.log("Failed to send update.");
            }
        }

        // Log Removal
        const logEmbed = GenerateLogEmbed({
            title: "POST REMOVED",
            colourOverride: Colours.Orange.Aerospace,
            additionalFields: [
                {
                    name: "REMOVED BY",
                    value: `${interaction.user.username} (${interaction.user.id})`,
                },
                {
                    name: "REMOVAL REASON",
                    value: removalReason,
                },
                {
                    name: "POST CATEGORY",
                    value: fetchPost.post_category!.toUpperCase(),
                },
                {
                    name: "POST ROLE",
                    value: fetchPost.post_role,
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
                logChannel.send({
                    components: [logEmbed, cleanPreview],
                    flags: "IsComponentsV2",
                });
            }
        }

        if (interaction.message) {
            try {
                await interaction.message.delete();
            } catch (error) {
                if (
                    error instanceof DiscordAPIError &&
                    error.code === RESTJSONErrorCodes.UnknownMessage
                ) {
                    // Ignore: the source message may already be gone.
                } else {
                    console.warn("Failed to delete removal message:", error);
                }
            }
        }

        // Send Reply
        if (!failedTargets.length) {
            return await interaction.editReply({
                content: `Post successfully removed. Deleted: ${deletedCount}. Already missing: ${missingCount}.`,
            });
        }

        const failedSummary = failedTargets
            .slice(0, 5)
            .map(
                (target) =>
                    `- ${target.guildId ?? "unknown-guild"} / ${target.channelId} / ${
                        target.messageId
                    }: ${target.reason}`
            )
            .join("\n");

        return await interaction.editReply({
            content: [
                `Post removed, but ${failedTargets.length} delivery message(s) failed to delete.`,
                `Deleted: ${deletedCount}. Already missing: ${missingCount}.`,
                failedSummary ? "Failures:\n" + failedSummary : "",
            ]
                .filter(Boolean)
                .join("\n"),
        });
    }
}
