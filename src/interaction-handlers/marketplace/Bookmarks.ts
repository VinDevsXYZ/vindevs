import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import { type StringSelectMenuInteraction } from "discord.js";
import {
    addMarketplaceBookmark,
    removeMarketplaceBookmark,
} from "@/services/MarketplaceService/userData";

export class BookmarkHandler extends InteractionHandler {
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
        if (
            interaction.customId !== "MARKETPLACE_BOOKMARK_ADD" &&
            interaction.customId !== "MARKETPLACE_BOOKMARK_REMOVE"
        ) {
            return this.none();
        }

        if (!interaction.values.length) return this.none();

        return this.some({ action: interaction.customId });
    }

    public async run(
        interaction: StringSelectMenuInteraction,
        data: { action: string }
    ) {
        const postIds = interaction.values;
        const action = data.action === "MARKETPLACE_BOOKMARK_REMOVE" ? "remove" : "add";

        await interaction.deferReply({ flags: ["Ephemeral"] });

        const results: string[] = [];

        for (const postId of postIds) {
            try {
                if (action === "add") {
                    const added = await addMarketplaceBookmark(
                        interaction.user.id,
                        postId
                    );
                    if (added) {
                        results.push(`Bookmarked \`${postId}\``);
                    } else {
                        results.push(`Already bookmarked \`${postId}\``);
                    }
                } else {
                    const removed = await removeMarketplaceBookmark(
                        interaction.user.id,
                        postId
                    );
                    if (removed) {
                        results.push(`Removed bookmark \`${postId}\``);
                    } else {
                        results.push(`No bookmark found for \`${postId}\``);
                    }
                }
            } catch (error) {
                const message =
                    error instanceof Error ? error.message : "Unexpected error";
                results.push(`Failed to update \`${postId}\`: ${message}`);
            }
        }

        await interaction.editReply({
            content: results.join("\n"),
        });
    }
}
