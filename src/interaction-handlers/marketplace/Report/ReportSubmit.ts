import { Prisma } from "@utils/prisma";

/* Dependencies */
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ModalSubmitInteraction,
    type GuildTextBasedChannel,
} from "discord.js";

/* Functions */
import cache from "node-cache";
import GenerateReportPreview from "@services/MarketplaceService/functions/Posts/GenerateReportPreview";
import { FetchPost } from "@services/MarketplaceService/functions/PostManager";
import { resolveReviewChannelId } from "@services/MarketplaceService/config";

/* Ratelimit */
const ratelimit = new cache({
    stdTTL: 900, // 15 Minutes
});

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
        if (!interaction.customId.startsWith("MARKETPLACE_POST_REPORT"))
            return this.none();

        return this.some();
    }

    // Interaction Run
    public async run(interaction: ModalSubmitInteraction) {
        // Ratelimit Check
        if (ratelimit.has(interaction.user.id)) {
            const ttl = Math.floor(
                ratelimit.getTtl(interaction.user.id)! / 1000
            );
            return await interaction.reply({
                content: `You still have to wait until <t:${ttl}:t> (<t:${ttl}:R>) to report another post.`,
                flags: ["Ephemeral"],
            });
        }

        // Defer Reply
        await interaction.deferReply({
            flags: ["Ephemeral"],
        });

        // Variables
        const postId = interaction.customId.split("_")[3];
        const reportReason = interaction.fields.getTextInputValue("reason");
        if (!postId || !reportReason) return;

        // Fetch Post
        const fetchPost = await FetchPost(postId);
        if (!fetchPost) return;

        const guildId = interaction.guildId ?? interaction.guild?.id;
        const effectiveGuildId = fetchPost.guildId ?? guildId;
        if (!effectiveGuildId) {
            return await interaction.editReply({
                content:
                    "Unable to locate the guild context for this marketplace post.",
            });
        }

        // Fetch Review Channel
        const reviewChannelId = await resolveReviewChannelId(effectiveGuildId);
        if (!reviewChannelId) {
            return await interaction.editReply({
                content:
                    "The review channel is not configured. Please complete the VinDevs setup.",
            });
        }

        const reviewChannel =
            interaction.client.channels.cache.get(reviewChannelId) ??
            (await interaction.client.channels
                .fetch(reviewChannelId)
                .catch(() => null));
        if (!reviewChannel || !reviewChannel.isTextBased()) {
            return await interaction.editReply({
                content:
                    "Unable to reach the configured review channel. Update the VinDevs setup and try again.",
            });
        }

        // Update Post
        await Prisma.marketplacePost.update({
            where: {
                post_id: postId,
            },
            data: {
                reported_reason: reportReason,
                guildId: effectiveGuildId,
            },
        });

        const reportPreview = await GenerateReportPreview(fetchPost.post_id, {
            name: interaction.user.username,
            id: interaction.user.id,
        });
        if (!reportPreview) {
            return await interaction.editReply({
                content:
                    "Failed to generate the report preview for staff. Please try again.",
            });
        }

        try {
            await (reviewChannel as GuildTextBasedChannel).send({
                components: [reportPreview],
                flags: "IsComponentsV2",
            });
        } catch (error) {
            console.error("Failed to dispatch marketplace report:", error);
            return await interaction.editReply({
                content:
                    "The report could not be delivered to staff. Please try again.",
            });
        }

        ratelimit.set(interaction.user.id, true);

        // Return Edits
        return await interaction.editReply({
            content: "Successfully reported this post.",
        });
    }
}
