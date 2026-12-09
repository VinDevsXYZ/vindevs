import { Prisma } from "@utils/prisma";

/* Dependencies */
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ButtonInteraction,
    TextDisplayBuilder,
    ContainerBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    DiscordAPIError,
    RESTJSONErrorCodes,
} from "discord.js";

/* Functions */
import cache from "node-cache";
import { postMarketplaceReviewPreview } from "@/services/MarketplaceService/functions/Posts/postReviewPreview";
import { resolveSkillRoleKey } from "@/services/SkillRoleService";
import {
    hasAcceptedMarketplaceTerms,
    recordMarketplaceHistory,
} from "@/services/MarketplaceService/userData";
import { resolveSubmissionMute } from "@/services/SubmissionMuteService";
import { EDITABLE_MARKETPLACE_POST_STATUSES } from "@/services/MarketplaceService/constants";

/* Rate Limit */
const ratelimit = new cache({ stdTTL: 900 }); // 15 Minutes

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
        if (
            interaction.customId !== "MARKETPLACE_SUBMIT" &&
            !interaction.customId.startsWith("MARKETPLACE_SUBMIT_")
        )
            return this.none();

        return this.some();
    }

    // Interaction Run
    public async run(interaction: ButtonInteraction) {
        const [, postIdFromConfirm] = interaction.customId.split(":");
        const isConfirm = interaction.customId.startsWith("MARKETPLACE_SUBMIT_CONFIRM");
        const isCancel = interaction.customId === "MARKETPLACE_SUBMIT_CANCEL";

        const guildId = interaction.guildId ?? interaction.guild?.id;
        if (!guildId) {
            return await interaction.reply({
                content:
                    "Marketplace submissions must take place inside a Discord server.",
                flags: ["Ephemeral"],
            });
        }

        const acceptedTerms = await hasAcceptedMarketplaceTerms(
            interaction.user.id
        );
        if (!acceptedTerms) {
            await interaction.reply({
                content:
                    "Agree to the VinDevs marketplace terms with `/market` before submitting a listing.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const muteProfile = await Prisma.userProfile.findUnique({
            where: { discordId: interaction.user.id },
            select: {
                marketplaceMuteUntil: true,
                marketplaceMuteReason: true,
                marketplaceMuteById: true,
            },
        });
        const muteStatus = resolveSubmissionMute(muteProfile, "marketplace");
        if (muteStatus.active) {
            await interaction.reply({
                content: `Marketplace submissions are muted until ${
                    muteStatus.until?.toLocaleString() ?? "further notice"
                }. ${muteStatus.reason ? `Reason: ${muteStatus.reason}` : ""}`.trim(),
                flags: ["Ephemeral"],
            });
            return;
        }

        // Check Ratelimit on actual confirmation
        if (isConfirm && ratelimit.has(interaction.user.id)) {
            const ttl = Math.floor(
                ratelimit.getTtl(interaction.user.id)! / 1000
            );
            return await interaction.reply({
                content: `You still have to wait until <t:${ttl}:t> (<t:${ttl}:R>) to submit another post.`,
                flags: ["Ephemeral"],
            });
        }

        const safeDeferUpdate = async () => {
            try {
                await interaction.deferUpdate();
                return true;
            } catch (error) {
                if (
                    error instanceof DiscordAPIError &&
                    error.code === RESTJSONErrorCodes.UnknownInteraction
                ) {
                    return false;
                }
                throw error;
            }
        };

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

        const safeDisableSourceMessage = async () => {
            if (!interaction.message || !("edit" in interaction.message)) {
                return false;
            }
            try {
                await interaction.message.edit({
                    components: [],
                });
                return true;
            } catch (error) {
                if (
                    error instanceof DiscordAPIError &&
                    (error.code === RESTJSONErrorCodes.UnknownInteraction ||
                        error.code === RESTJSONErrorCodes.UnknownMessage ||
                        error.code ===
                            RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged)
                ) {
                    return false;
                }
                throw error;
            }
        };

        const draft = await Prisma.marketplacePost.findFirst({
            where: {
                post_status: {
                    in: [...EDITABLE_MARKETPLACE_POST_STATUSES],
                },
                author_id: interaction.user.id,
                guildId,
            },
            orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
        });
        if (!draft) {
            await interaction.reply({
                content:
                    "No draft found. Use the edit buttons to build a listing first.",
                flags: ["Ephemeral"],
            });
            return;
        }
        if (isCancel) {
            await safeDeferUpdate();
            await safeDisableSourceMessage();
            await safeFollowUp({
                content: "Submission cancelled.",
                flags: ["Ephemeral"],
            });
            return;
        }
        await safeDeferUpdate();

        const missingContent: string[] = [];
        const missingPayment: string[] = [];

        if (!draft.post_title || draft.post_title.trim().length < 6) {
            missingContent.push("Add a descriptive title (min 6 characters).");
        }
        if (
            !draft.post_description ||
            draft.post_description.trim().length < 20
        ) {
            missingContent.push(
                "Expand your description (min 20 characters)."
            );
        }
        if (!draft.post_category) {
            missingContent.push("Pick a listing category.");
        }
        if (!draft.post_role) {
            missingContent.push("Select the role this listing targets.");
        }

        if (!draft.payment_method) {
            missingPayment.push("Choose a payment method.");
        }
        if (
            !draft.payment_usd &&
            !draft.payment_robux &&
            !draft.payment_percentage
        ) {
            missingPayment.push("Provide at least one payment amount.");
        }

        if (missingContent.length || missingPayment.length) {
            const issueLines = [
                ...missingContent.map((item) => `- ${item}`),
                ...missingPayment.map((item) => `- ${item}`),
            ];
            await safeFollowUp({
                content: [
                    "Your draft still needs a few updates before it can be submitted:",
                    ...issueLines,
                    "Use the edit buttons to complete these items, then try again.",
                ].join("\n"),
                flags: ["Ephemeral"],
            });
            return;
        }

        const normalizedRole = draft.post_role
            ? resolveSkillRoleKey(draft.post_role)
            : "";

        if (!isConfirm) {
            const confirmRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(`MARKETPLACE_SUBMIT_CONFIRM:${draft.post_id}`)
                    .setLabel("Confirm & Submit")
                    .setStyle(ButtonStyle.Success),
                new ButtonBuilder()
                    .setCustomId("MARKETPLACE_SUBMIT_CANCEL")
                    .setLabel("Cancel")
                    .setStyle(ButtonStyle.Secondary)
            );

            const paymentParts = [
                draft.payment_usd ? `$${draft.payment_usd}` : null,
                draft.payment_robux ? `${draft.payment_robux} R$` : null,
                draft.payment_percentage ? `${draft.payment_percentage}%` : null,
            ].filter(Boolean);
            const paymentSummary = draft.payment_method
                ? `${draft.payment_method}${paymentParts.length ? " - " + paymentParts.join(" / ") : ""}`
                : paymentParts.length
                  ? paymentParts.join(" / ")
                  : "Not set";
            const description =
                typeof draft.post_description === "string"
                    ? draft.post_description.trim()
                    : "";
            const descriptionSnippet =
                description.length > 700
                    ? `${description.slice(0, 697)}...`
                    : description || "No description yet.";

            const confirmContainer = new ContainerBuilder().setAccentColor(
                0x5865f2
            );
            confirmContainer.addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "## Review your listing",
                        "Check the preview below, then confirm to send it to staff.",
                    ].join("\n")
                ),
                new TextDisplayBuilder().setContent(
                    [
                        `**Title:** ${draft.post_title ?? "Untitled"}`,
                        `**Category:** ${draft.post_category ?? "—"} - **Role:** ${draft.post_role ?? "—"}`,
                        `**Payment:** ${paymentSummary}`,
                    ].join("\n")
                )
            );
            confirmContainer.addSeparatorComponents((sep) => sep.setSpacing(1));
            confirmContainer.addTextDisplayComponents(
                new TextDisplayBuilder().setContent(descriptionSnippet)
            );
            confirmContainer.addSeparatorComponents((sep) => sep.setSpacing(1));
            confirmContainer.addActionRowComponents(confirmRow);

            await safeFollowUp({
                components: [confirmContainer],
                flags: ["IsComponentsV2", "Ephemeral"],
            });
            return;
        }

        // Flip the draft to Pending so the generated card reflects the
        // submitted state, then route the review card to the central staff
        // server (falling back to this guild's review channel only when no
        // staff server is registered).
        await Prisma.marketplacePost.update({
            where: {
                post_id: draft.post_id,
            },
            data: {
                post_status: "Pending",
                guildId,
                reject_reason: null,
                reviewFeedback: null,
                reviewedAt: null,
                revisionReminderSentAt: null,
                reviewer_id: null,
            },
        });

        await recordMarketplaceHistory(
            interaction.user.id,
            draft.post_id,
            "submitted",
            {
                guildId,
            }
        );

        let reviewResult;
        try {
            reviewResult = await postMarketplaceReviewPreview({
                postId: draft.post_id,
                authorId: interaction.user.id,
                sourceGuildId: guildId,
                source: "submit",
            });
        } catch (error) {
            console.error(
                "Failed to post marketplace submission preview:",
                error
            );
            reviewResult = null;
        }

        if (!reviewResult || !reviewResult.delivered) {
            // Restore the editable draft so the author can retry instead of
            // being stuck with a Pending listing no reviewer ever saw. The
            // Pending flip above wiped the review context, so put every field
            // back, otherwise a resubmitted RevisionsRequired post loses its
            // staff note and (with reviewedAt nulled) is skipped forever by the
            // revision-deadline sweep.
            await Prisma.marketplacePost
                .update({
                    where: { post_id: draft.post_id },
                    data: {
                        post_status: draft.post_status,
                        reject_reason: draft.reject_reason,
                        reviewFeedback: draft.reviewFeedback,
                        reviewedAt: draft.reviewedAt,
                        revisionReminderSentAt: draft.revisionReminderSentAt,
                        reviewer_id: draft.reviewer_id,
                    },
                })
                .catch(() => null);
            await safeFollowUp({
                content:
                    "We couldn't route your listing to staff for review yet. Please try again shortly.",
                flags: ["Ephemeral"],
            });
            return;
        }

        ratelimit.set(interaction.user.id, true);

        await safeDisableSourceMessage();
        await safeFollowUp({
            content: "Your post has been sent to staff for review.",
            flags: ["Ephemeral"],
        });
        return;
    }
}
