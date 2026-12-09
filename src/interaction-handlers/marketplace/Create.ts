// Dependencies
import GeneratePostPreview from "@/services/MarketplaceService/functions/Posts/GenerateClientPreview";
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ButtonInteraction,
    DiscordAPIError,
    RESTJSONErrorCodes,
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
        if (interaction.customId !== "MARKETPLACE_CREATE") return this.none();

        return this.some();
    }

    // Interaction Run
    public async run(interaction: ButtonInteraction) {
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

        // Generate Post Preview
        let PostPreview;
        try {
            PostPreview = await GeneratePostPreview(interaction);
        } catch (error) {
            console.error("Failed to build marketplace draft preview:", error);
            await interaction.followUp({
                content:
                    "We couldn't open your draft right now. Run `/market` again in a moment.",
                flags: ["Ephemeral"],
            });
            return;
        }

        // If Not Exist
        if (!PostPreview) return;

        // Return Edits
        try {
            await interaction.editReply({
                components: [PostPreview],
                flags: ["IsComponentsV2"],
            });
        } catch (error) {
            if (
                error instanceof DiscordAPIError &&
                error.code === RESTJSONErrorCodes.UnknownInteraction
            ) {
                return;
            }
            throw error;
        }
    }
}
