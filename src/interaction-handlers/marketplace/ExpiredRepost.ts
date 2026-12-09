import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";
import { fetchUserProfile } from "@/services/secondProfileService";
import { resolveSubmissionMute } from "@/services/SubmissionMuteService";
import { hasAcceptedMarketplaceTerms } from "@/services/MarketplaceService/userData";
import { repostMarketplacePost } from "@/services/MarketplaceService/functions/PostManager";
import { MARKETPLACE_POST_RETENTION_DAYS } from "@/services/MarketplaceService/constants";
import { Prisma } from "@utils/prisma";

const EXPIRED_REPOST_PREFIX = "MARKETPLACE_EXPIRED_REPOST:";
const activeReposts = new Set<string>();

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
        if (!interaction.customId.startsWith(EXPIRED_REPOST_PREFIX)) {
            return this.none();
        }
        return this.some();
    }

    public async run(interaction: ButtonInteraction) {
        const postId = interaction.customId.slice(EXPIRED_REPOST_PREFIX.length);
        const lockKey = `${interaction.user.id}:${postId}`;
        if (!postId || activeReposts.has(lockKey)) {
            await interaction.reply({
                content: "That repost is already in progress.",
            });
            return;
        }

        activeReposts.add(lockKey);
        await interaction.deferReply();

        try {
            const profile = await fetchUserProfile(interaction.user.id);
            if (!profile?.robloxId) {
                throw new Error(
                    "Verify your Roblox account before reposting marketplace listings."
                );
            }
            const muteStatus = resolveSubmissionMute(profile as any, "marketplace");
            if (muteStatus.active) {
                throw new Error(
                    `Marketplace reposting is muted until ${
                        muteStatus.until?.toLocaleString() ?? "further notice"
                    }.`
                );
            }
            if (!(await hasAcceptedMarketplaceTerms(interaction.user.id))) {
                throw new Error(
                    "Accept the VinDevs marketplace terms before reposting listings."
                );
            }

            const sourcePost = await Prisma.marketplacePost.findUnique({
                where: { post_id: postId },
                select: { post_id: true },
            });
            if (!sourcePost) {
                await interaction.editReply({
                    content: `This listing has already been removed, marketplace listings are retired ${MARKETPLACE_POST_RETENTION_DAYS} days after posting. Your removal DM contains a full copy; use the listing builder to publish it again.`,
                });
                return;
            }

            const repost = await repostMarketplacePost({
                sourcePostId: postId,
                userId: interaction.user.id,
            });
            await interaction.editReply({
                content: `Your listing was reposted successfully: ${repost.messageUrl}`,
            });
        } catch (error) {
            await interaction.editReply({
                content:
                    error instanceof Error
                        ? `Repost failed: ${error.message}`
                        : "Repost failed. Please try again.",
            });
        } finally {
            activeReposts.delete(lockKey);
        }
    }
}
