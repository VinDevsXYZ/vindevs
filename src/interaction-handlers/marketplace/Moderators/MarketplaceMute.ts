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
        if (!interaction.customId.startsWith("MARKETPLACE_POST_MUTE")) {
            return this.none();
        }
        return this.some();
    }

    public async run(interaction: ButtonInteraction) {
        const postId = interaction.customId.split("_")[3];
        if (!postId) return;

        const modal = new ModalBuilder()
            .setCustomId(`MARKETPLACE_POST_MUTE_SUBMIT_${postId}`)
            .setTitle("Marketplace Submission Mute");

        const durationInput = new TextInputBuilder()
            .setCustomId("duration")
            .setLabel("Duration (e.g. 2h, 3d, perm)")
            .setPlaceholder("2h, 3d, perm")
            .setMinLength(2)
            .setMaxLength(16)
            .setStyle(TextInputStyle.Short)
            .setRequired(true);

        const reasonInput = new TextInputBuilder()
            .setCustomId("reason")
            .setLabel("Reason (optional)")
            .setPlaceholder("Why is this user muted from marketplace submissions?")
            .setMaxLength(240)
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(false);

        modal.addComponents(
            new ActionRowBuilder<TextInputBuilder>().addComponents(durationInput),
            new ActionRowBuilder<TextInputBuilder>().addComponents(reasonInput)
        );

        await interaction.showModal(modal);
    }
}
