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
        if (!interaction.customId.startsWith("MARKETPLACE_POST_REMOVE"))
            return this.none();

        return this.some();
    }

    // Interaction Run
    public async run(interaction: ButtonInteraction) {
        // Variables
        const postId = interaction.customId.split("_")[3];
        if (!postId) return;

        // Create Modal
        const removePostModal = new ModalBuilder()
            .setCustomId("MARKETPLACE_POST_REMOVE_" + postId)
            .setTitle("Remove Post");

        const removalReasonInput = new TextInputBuilder()
            .setCustomId("reason")
            .setLabel("Removal Reason")
            .setPlaceholder("The reason for removing this post.")
            .setMaxLength(512)
            .setMinLength(5)
            .setStyle(TextInputStyle.Short)
            .setRequired(true);

        removePostModal.addComponents(
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                removalReasonInput
            )
        );

        // Send Reply
        await interaction.showModal(removePostModal);
    }
}
