// Dependencies
import GeneratePostPreview from "@/services/MarketplaceService/functions/Posts/GenerateClientPreview";
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import { type StringSelectMenuInteraction } from "discord.js";

// Functions
import { loadDraftFromPost } from "@/services/MarketplaceService/functions/PostManager";

export class SelectHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.SelectMenu,
        });
    }

    public override parse(interaction: StringSelectMenuInteraction) {
        if (interaction.customId !== "MARKETPLACE_REPOST_SELECT") {
            return this.none();
        }

        if (!interaction.values.length) return this.none();

        return this.some();
    }

    public async run(interaction: StringSelectMenuInteraction) {
        const postId = interaction.values[0];
        const guildId = interaction.guildId ?? interaction.guild?.id;
        if (!guildId) {
            await interaction.reply({
                content:
                    "Marketplace reposts can only be prepared inside a Discord guild.",
                flags: ["Ephemeral"],
            });
            return;
        }

        try {
            await interaction.deferReply({ flags: ["Ephemeral"] });
            await loadDraftFromPost(postId, interaction.user.id, guildId);

            const preview = await GeneratePostPreview(interaction);
            if (!preview) {
                await interaction.editReply({
                    content:
                        "We refreshed your draft, but couldn't generate the preview. Use `/market` again to load the builder.",
                });
                return;
            }

            await interaction.editReply({
                content: null,
                components: [preview],
                flags: ["IsComponentsV2"],
            });
        } catch (error) {
            console.error("Failed to load repost draft:", error);
            const message =
                error instanceof Error ? error.message : "Unable to load draft.";
            if (interaction.deferred || interaction.replied) {
                await interaction.editReply({
                    content: `Repost failed: ${message}`,
                    components: [],
                });
            } else {
                await interaction.reply({
                    content: `Repost failed: ${message}`,
                    flags: ["Ephemeral"],
                });
            }
        }
    }
}
