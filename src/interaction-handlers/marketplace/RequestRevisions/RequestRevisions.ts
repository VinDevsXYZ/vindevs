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
        if (!interaction.customId.startsWith("MARKETPLACE_POST_REQUEST_REVISIONS"))
            return this.none();

        return this.some();
    }

    public async run(interaction: ButtonInteraction) {
        const postId = interaction.customId.split("_")[4];
        if (!postId) return;

        const revisionModal = new ModalBuilder()
            .setCustomId("MARKETPLACE_POST_REQUEST_REVISIONS_" + postId)
            .setTitle("Request Revisions");

        const revisionReasonInput = new TextInputBuilder()
            .setCustomId("reason")
            .setLabel("Revision note")
            .setPlaceholder("Describe what must be changed before this listing can be approved.")
            .setMaxLength(750)
            .setMinLength(5)
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true);

        revisionModal.addComponents(
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                revisionReasonInput
            )
        );

        await interaction.showModal(revisionModal);
    }
}
