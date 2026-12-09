// Dependencies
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
import { EDITABLE_MARKETPLACE_POST_STATUSES } from "@/services/MarketplaceService/constants";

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
        if (interaction.customId !== "marketplace.modal.editpayment")
            return this.none();

        return this.some();
    }

    // Interaction Run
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

        const guildId = interaction.guildId ?? interaction.guild?.id;
        if (!guildId) return;

        // Fetch Existing Post Data
        const fetchPost = await Prisma.marketplacePost.findFirst({
            where: {
                post_status: {
                    in: [...EDITABLE_MARKETPLACE_POST_STATUSES],
                },
                author_id: interaction.user.id,
                guildId,
            },
            orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
        });

        // Validation
        if (!fetchPost) {
            return;
        }

        // Variables
        const paymentRobux = interaction.fields.getTextInputValue("robux");
        const paymentUSD = interaction.fields.getTextInputValue("usd");
        const paymentPercentage = interaction.fields.getTextInputValue("percentage");

        // Update Data
        const updateData: any = {};

        // Validate Data
        const { default: Validator } = await import("validator");
        const normalizedRobux = (paymentRobux || "").replace(/[^0-9]/g, "");
        if (!paymentRobux.trim()) {
            updateData.payment_robux = "";
        } else if (Validator.isInt(normalizedRobux) && normalizedRobux.length <= 10) {
            updateData.payment_robux = normalizedRobux;
        }

        const normalizedUsd = (paymentUSD || "").replace(/[^0-9.]/g, "");
        if (!paymentUSD.trim()) {
            updateData.payment_usd = "";
        } else if (Validator.isNumeric(normalizedUsd) && normalizedUsd.length <= 20) {
            updateData.payment_usd = normalizedUsd;
        }

        const normalizedPercent = (paymentPercentage || "").replace(/[^0-9]/g, "");
        if (!paymentPercentage.trim()) {
            updateData.payment_percentage = "";
        } else if (Validator.isInt(normalizedPercent) && normalizedPercent.length <= 2) {
            updateData.payment_percentage = normalizedPercent;
        }

        if (!Object.keys(updateData).length) {
            await interaction.followUp({
                content: "No payment changes were saved. Please double-check the values and try again.",
                flags: ["Ephemeral"],
            });
            return;
        }

        // Update Post
        await Prisma.marketplacePost.update({
            where: {
                post_id: fetchPost.post_id,
            },
            data: updateData,
        });

        // Generate Post Preview
        try {
            const { default: GeneratePostPreview } = await import(
                "@/services/MarketplaceService/functions/Posts/GenerateClientPreview"
            );
            const postPreview = await GeneratePostPreview(interaction);
            if (!postPreview) {
                await interaction.followUp({
                    content:
                        "We couldn't rebuild the preview. Run `/market` to refresh your draft manually.",
                    flags: ["Ephemeral"],
                });
                return;
            }

            await interaction.editReply({
                components: [postPreview],
                flags: ["IsComponentsV2"],
            });
        } catch (error) {
            console.error(
                "Failed to rebuild marketplace preview after payment update:",
                error
            );
            if (
                error instanceof DiscordAPIError &&
                (error.code === RESTJSONErrorCodes.UnknownInteraction ||
                    error.code ===
                        RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged)
            ) {
                return;
            }
            try {
                await interaction.followUp({
                    content:
                        "We saved your payment changes but couldn't refresh the preview automatically. Run `/market` to see the latest state.",
                    flags: ["Ephemeral"],
                });
            } catch (followUpError) {
                if (
                    !(
                        followUpError instanceof DiscordAPIError &&
                        (followUpError.code ===
                            RESTJSONErrorCodes.UnknownInteraction ||
                            followUpError.code ===
                                RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged)
                    )
                ) {
                    throw followUpError;
                }
            }
        }
    }
}
