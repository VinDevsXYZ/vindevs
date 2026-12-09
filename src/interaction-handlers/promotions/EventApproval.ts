import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ButtonInteraction,
    DiscordAPIError,
    RESTJSONErrorCodes,
} from "discord.js";
import { handlePromotionEventDecision } from "@/services/PromotionService";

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
        if (
            interaction.customId.startsWith("PROMOTION_EVENT_APPROVE_") ||
            interaction.customId.startsWith("PROMOTION_EVENT_REJECT_")
        ) {
            return this.some();
        }
        return this.none();
    }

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

        const [prefix, , action, eventId] = interaction.customId.split("_");
        if (!eventId) return;
        const decision = action === "APPROVE" ? "approve" : "reject";

        try {
            const result = await handlePromotionEventDecision(
                eventId,
                decision,
                interaction.user.id
            );
            await interaction.followUp({
                content:
                    decision === "approve"
                        ? `Event approved. Status: ${result.status}.`
                        : "Event rejected.",
                flags: ["Ephemeral"],
            });
        } catch (error) {
            await interaction.followUp({
                content:
                    error instanceof Error
                        ? error.message
                        : "Unable to update the event.",
                flags: ["Ephemeral"],
            });
        }
    }
}
