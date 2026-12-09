// Dependencies
import { Prisma } from "@utils/prisma";
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ButtonInteraction,
    ActionRowBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
} from "discord.js";
import { EDITABLE_MARKETPLACE_POST_STATUSES } from "@/services/MarketplaceService/constants";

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
        if (interaction.customId !== "marketplace.button.editpayment")
            return this.none();

        return this.some();
    }

    // Interaction Run
    public async run(interaction: ButtonInteraction) {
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

        // Create Modal
        const createdModal = new ModalBuilder()
            .setCustomId("marketplace.modal.editpayment")
            .setTitle("Edit Post Payment");

        // Create Text Fields
        const paymentRobux = new TextInputBuilder()
            .setCustomId("robux")
            .setStyle(TextInputStyle.Short)
            .setLabel("Robux (R$)")
            .setPlaceholder("2000")
            .setValue(fetchPost.payment_robux ? fetchPost.payment_robux : "")
            .setMaxLength(10)
            .setRequired(false);
        const paymentUSD = new TextInputBuilder()
            .setCustomId("usd")
            .setStyle(TextInputStyle.Short)
            .setLabel("USD ($)")
            .setPlaceholder("20")
            .setValue(fetchPost.payment_usd ? fetchPost.payment_usd : "")
            .setMaxLength(20)
            .setRequired(false);
        const paymentPercentage = new TextInputBuilder()
            .setCustomId("percentage")
            .setStyle(TextInputStyle.Short)
            .setLabel("Percentage (%)")
            .setPlaceholder("75")
            .setValue(
                fetchPost.payment_percentage ? fetchPost.payment_percentage : ""
            )
            .setMaxLength(2)
            .setRequired(false);

        const paymentRobuxAR =
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                paymentRobux
            );
        const paymentUSDAR =
            new ActionRowBuilder<TextInputBuilder>().addComponents(paymentUSD);
        const paymentPercentageAR =
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                paymentPercentage
            );

        // Add Modal
        createdModal.addComponents([
            paymentRobuxAR,
            paymentUSDAR,
            paymentPercentageAR,
        ]);

        // Return Edits
        await interaction.showModal(createdModal);
    }
}
