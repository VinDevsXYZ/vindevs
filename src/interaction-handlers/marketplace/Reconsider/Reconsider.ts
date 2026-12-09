import { Prisma } from "@utils/prisma";
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ButtonInteraction,
    DiscordAPIError,
    RESTJSONErrorCodes,
} from "discord.js";

import { postMarketplaceReviewPreview } from "@services/MarketplaceService/functions/Posts/postReviewPreview";
import { FetchPost } from "@services/MarketplaceService/functions/PostManager";
import { recordMarketplaceHistory } from "@/services/MarketplaceService/userData";
import { canReviewMarketplaceListing } from "@/services/MarketplaceService/utils/reviewAccess";

export class ButtonHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    public override parse(interaction: ButtonInteraction) {
        if (!interaction.customId.startsWith("MARKETPLACE_POST_RECONSIDER")) {
            return this.none();
        }
        return this.some();
    }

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

        const postId = interaction.customId.split("_")[3];
        if (!postId) return;

        const fetchPost = await FetchPost(postId);
        if (!fetchPost) return;

        const permissionGuildId =
            interaction.guildId ?? interaction.guild?.id ?? fetchPost.guildId ?? null;
        if (!permissionGuildId) {
            await safeFollowUp({
                content: "Unable to determine guild context for this listing.",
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
            routeGuildId:
                fetchPost.sourceGuildId ?? fetchPost.guildId ?? permissionGuildId,
            memberRoleIds: memberRoles,
        });
        if (!canReview) {
            await safeFollowUp({
                content: "Only Marketplace staff can reconsider listings.",
                flags: ["Ephemeral"],
            });
            return;
        }

        if (fetchPost.post_status === "Approved") {
            await safeFollowUp({
                content: "This listing is already approved.",
                flags: ["Ephemeral"],
            });
            return;
        }
        if (
            fetchPost.post_status !== "Rejected" &&
            fetchPost.post_status !== "RevisionsRequired"
        ) {
            await safeFollowUp({
                content: "This listing is not currently closed for review.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const updated = await Prisma.marketplacePost.updateMany({
            where: {
                post_id: postId,
                post_status: {
                    in: ["Rejected", "RevisionsRequired"],
                },
            },
            data: {
                post_status: "Pending",
                reject_reason: null,
                reviewFeedback: null,
                reviewedAt: null,
                revisionReminderSentAt: null,
                reviewer_id: null,
            },
        });

        if (!updated.count) {
            await safeFollowUp({
                content: "This listing is already pending review.",
                flags: ["Ephemeral"],
            });
            return;
        }

        await recordMarketplaceHistory(fetchPost.author_id, postId, "reconsidered", {
            reviewerId: interaction.user.id,
        });

        try {
            // Reopened listings return to the central staff review queue
            // rather than being reposted into whichever channel the button
            // was pressed in.
            await postMarketplaceReviewPreview({
                postId,
                authorId: fetchPost.author_id,
                sourceGuildId:
                    fetchPost.sourceGuildId ??
                    fetchPost.guildId ??
                    interaction.guildId ??
                    null,
                source: "reconsider",
            });
        } catch (error) {
            console.error("Failed to re-post marketplace review preview:", error);
        }

        await safeFollowUp({
            content: "Listing reopened for review.",
            flags: ["Ephemeral"],
        });
    }
}
