// Dependencies
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ButtonInteraction,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
} from "discord.js";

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
        if (!interaction.customId.startsWith("MARKETPLACE_POST_REPORT"))
            return this.none();

        return this.some();
    }

    // Interaction Run
    public async run(interaction: ButtonInteraction) {
        // Variables
        const postId = interaction.customId.split("_")[3];
        if (!postId) return;

        // Create Modal
        const reportModal = new ModalBuilder()
            .setCustomId("MARKETPLACE_POST_REPORT_" + postId)
            .setTitle("Report Post");

        const reportReasonInput = new TextInputBuilder()
            .setCustomId("reason")
            .setLabel("Reason")
            .setPlaceholder("The reason for reporting this post.")
            .setMaxLength(512)
            .setMinLength(5)
            .setStyle(TextInputStyle.Short)
            .setRequired(true);

        reportModal.addComponents(
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                reportReasonInput
            )
        );

        // Send Reply
        await interaction.showModal(reportModal);
    }
}
