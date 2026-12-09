// Dependencies
import { Prisma } from "@utils/prisma";
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import { type StringSelectMenuInteraction } from "discord.js";
import { EDITABLE_MARKETPLACE_POST_STATUSES } from "@/services/MarketplaceService/constants";

export class ModalHandler extends InteractionHandler {
    // Create Constructor
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.SelectMenu,
        });
    }

    // Interaction ID Check
    public override parse(interaction: StringSelectMenuInteraction) {
        if (interaction.customId !== "marketplace.select.editpayment")
            return this.none();

        return this.some();
    }

    // Interaction Run
    public async run(interaction: StringSelectMenuInteraction) {
        await interaction.deferUpdate();
        const guildId = interaction.guildId ?? interaction.guild?.id;
        if (!guildId) return;

        // Fetch Existing Post Data
        const fetchPost = await Prisma.marketplacePost.findFirst({
            where: {
                post_status: {
                    in: [...EDITABLE_MARKETPLACE_POST_STATUSES],
                },
                author_id: interaction.user.id,
                guildId,
            },
            orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
        });

        // Validation
        if (!fetchPost) {
            return;
        }

        // Variables
        const selectedValues = interaction.values
            .map((value) => value.trim())
            .filter((value) => value.length > 0);
        const categoryValue = selectedValues.join(", ");

        // Update Post
        await Prisma.marketplacePost.update({
            where: {
                post_id: fetchPost.post_id,
            },
            data: {
                payment_method: categoryValue,
            },
        });

        // Generate Post Preview
        const { default: GeneratePostPreview } = await import(
            "@/services/MarketplaceService/functions/Posts/GenerateClientPreview"
        );
        const PostPreview = await GeneratePostPreview(interaction);

        // If Not Exist
        if (!PostPreview) return;

        // Return Edits
        await interaction.editReply({
            components: [PostPreview],
        });
    }
}
