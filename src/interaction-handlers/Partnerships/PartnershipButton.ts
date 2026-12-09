// Dependencies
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
        if (interaction.customId !== "PARTNERSHIP_APPLY") return this.none();

        return this.some();
    }

    // Interaction Run
    public async run(interaction: ButtonInteraction) {
        // Create Modal
        const createdModal = new ModalBuilder()
            .setCustomId("PARTNERSHIP_APPLY")
            .setTitle("Partnership Application");

        // Create Text Fields
        const serverInvite = new TextInputBuilder()
            .setCustomId("invite")
            .setStyle(TextInputStyle.Short)
            .setLabel("Server Invite")
            .setPlaceholder("https://discord.gg/vindevs")
            .setMaxLength(50)
            .setRequired(true);

        const serverDescription = new TextInputBuilder()
            .setCustomId("description")
            .setStyle(TextInputStyle.Paragraph)
            .setLabel("Server Description")
            .setPlaceholder("Tell us about your server.")
            .setMinLength(20)
            .setMaxLength(1200)
            .setRequired(true);

        const serverInformation = new TextInputBuilder()
            .setCustomId("information")
            .setStyle(TextInputStyle.Paragraph)
            .setLabel("Additional Information")
            .setPlaceholder("Anything else you would like us to know?")
            .setMinLength(20)
            .setMaxLength(1200)
            .setRequired(false);

        const serverInviteRow =
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                serverInvite
            );
        const serverDescriptionRow =
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                serverDescription
            );
        const serverInformationRow =
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                serverInformation
            );

        // Add Modal
        createdModal.addComponents([
            serverInviteRow,
            serverDescriptionRow,
            serverInformationRow,
        ]);

        // Return Edits
        await interaction.showModal(createdModal);
    }
}
