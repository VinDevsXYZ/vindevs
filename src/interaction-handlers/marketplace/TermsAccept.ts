import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import { ButtonInteraction } from "discord.js";
import { buildMarketplaceDashboard } from "@/services/MarketplaceService/functions/GenerateDashboard";
import { recordMarketplaceTermsAcceptance } from "@/services/MarketplaceService/userData";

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
        if (interaction.customId !== "MARKETPLACE_TERMS_ACCEPT") {
            return this.none();
        }
        return this.some();
    }

    public async run(interaction: ButtonInteraction) {
        const guildId = interaction.guildId ?? interaction.guild?.id ?? null;
        if (!guildId) {
            await interaction.reply({
                content:
                    "Marketplace tools require a server context. Please run `/market` inside a VinDevs guild.",
                flags: ["Ephemeral"],
            });
            return;
        }

        await interaction.deferUpdate();

        const acceptedAt = await recordMarketplaceTermsAcceptance(
            interaction.user.id
        );
        if (!acceptedAt) {
            await interaction.followUp({
                content:
                    "We couldn't record your acceptance right now. Please try again in a moment.",
                flags: ["Ephemeral"],
            });
            return;
        }

        try {
            const dashboard = await buildMarketplaceDashboard({
                userId: interaction.user.id,
                guildId,
                cachePolicy: "bypass",
            });

            await interaction.editReply({
                content: null,
                components: dashboard.components,
                flags: ["IsComponentsV2"],
            });
        } catch (error) {
            console.error(
                "Failed to refresh dashboard after marketplace terms acceptance:",
                error
            );
            await interaction.editReply({
                content:
                    "Marketplace terms accepted. Run `/market` again to refresh your dashboard.",
                components: [],
                flags: ["IsComponentsV2"],
            });
        }
    }
}
