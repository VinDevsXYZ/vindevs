import Colours from "@utils/Colours";
import { Prisma } from "@utils/prisma";
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ModalSubmitInteraction,
    DiscordAPIError,
    RESTJSONErrorCodes,
} from "discord.js";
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
import {
    buildStandardDmEmbed,
    sendUserDirectMessage,
} from "@/services/MessagingService";
import Configuration from "@/Configuration";
import { MARKETPLACE_REVISION_TIMEOUT_MS } from "@/services/MarketplaceService/constants";

const buildMarketplaceBuilderUrl = (postId: string) =>
    `${Configuration.webApp.baseUrl.replace(/\/+$/, "")}/marketplace/create?post=${encodeURIComponent(
        postId
    )}`;

export class ModalHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.ModalSubmit,
        });
    }

    public override parse(interaction: ModalSubmitInteraction) {
        if (!interaction.customId.startsWith("MARKETPLACE_POST_REQUEST_REVISIONS"))
            return this.none();

        return this.some();
    }

    public async run(interaction: ModalSubmitInteraction) {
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

        const postId = interaction.customId.split("_")[4];
        const revisionReason = interaction.fields.getTextInputValue("reason")?.trim();
        if (!postId || !revisionReason) return;

        const fetchPost = await FetchPost(postId);
        if (!fetchPost) return;
        if (fetchPost.post_status !== "Pending") {
            await safeFollowUp({
                content: "This listing is no longer pending review.",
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
                content: "Only Marketplace staff can request listing revisions.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const reviewedAt = new Date();
        await Prisma.marketplacePost.update({
            where: { post_id: postId },
            data: {
                post_status: "RevisionsRequired",
                reviewer_id: interaction.user.id,
                reviewFeedback: revisionReason,
                reviewedAt,
                revisionReminderSentAt: null,
                reject_reason: null,
                guildId: routeGuildId ?? fetchPost.guildId ?? null,
                post_message_id: null,
                post_message_url: null,
                crossposted: false,
            },
        });

        await recordMarketplaceHistory(
            fetchPost.author_id,
            postId,
            "revisions_requested",
            {
                reviewerId: interaction.user.id,
                reason: revisionReason,
            }
        );

        const dueAt = new Date(
            reviewedAt.getTime() + MARKETPLACE_REVISION_TIMEOUT_MS
        );

        await sendUserDirectMessage({
            userId: fetchPost.author_id,
            embed: buildStandardDmEmbed({
                title: "Marketplace Listing Needs Revisions",
                colour: Colours.Orange.Aerospace,
                lines: [
                    `Your marketplace listing **${
                        fetchPost.post_title ?? "Untitled"
                    }** needs a few revisions before it can be approved.`,
                    `Staff note: ${revisionReason}`,
                    `Revision window: ${dueAt.toLocaleString()}`,
                ],
                footer: [
                    "Resubmit from the listing builder before the deadline.",
                    `Post ID: ${fetchPost.post_id}`,
                ],
            }),
            components: [
                {
                    type: 1,
                    components: [
                        {
                            type: 2,
                            style: 5,
                            label: "Open Listing Builder",
                            url: buildMarketplaceBuilderUrl(fetchPost.post_id),
                        },
                    ],
                },
            ],
        }).catch(() => null);

        const cleanPreview = await GeneratePostPreview(fetchPost.post_id, {
            hasButtons: false,
        }).catch(() => null);

        const logEmbed = GenerateLogEmbed({
            title: "REVISIONS REQUESTED",
            colourOverride: Colours.Orange.Aerospace,
            additionalFields: [
                {
                    name: "REVIEWED BY",
                    value: `${interaction.user.username} (${interaction.user.id})`,
                },
                {
                    name: "REVISION NOTE",
                    value: revisionReason,
                },
                {
                    name: "REVISION WINDOW",
                    value: dueAt.toLocaleString(),
                },
            ],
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
                await logChannel
                    .send({
                        components: cleanPreview ? [logEmbed, cleanPreview] : [logEmbed],
                        flags: "IsComponentsV2",
                    })
                    .catch(() => null);
            }
        }

        await clearMarketplaceReviewMessages(postId);
        if (interaction.message) {
            await interaction.message.delete().catch(() => null);
        }

        await safeFollowUp({
            content: "Revision request sent to the creator.",
            flags: ["Ephemeral"],
        });
    }
}
