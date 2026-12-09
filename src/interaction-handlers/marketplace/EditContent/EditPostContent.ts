// Dependencies
import { Prisma } from "@utils/prisma";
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
import { EDITABLE_MARKETPLACE_POST_STATUSES } from "@/services/MarketplaceService/constants";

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
        if (interaction.customId !== "marketplace.button.editcontent")
            return this.none();

        return this.some();
    }

    // Interaction Run
    public async run(interaction: ButtonInteraction) {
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

        // Create Modal
        const createdModal = new ModalBuilder()
            .setCustomId("marketplace.modal.editcontent")
            .setTitle("Edit Post Content");

        // Create Text Fields
        const postTitle = new TextInputBuilder()
            .setCustomId("title")
            .setStyle(TextInputStyle.Short)
            .setLabel("Title")
            .setPlaceholder("Hiring a scripter for an action RPG")
            .setMaxLength(50)
            .setRequired(false);
        const postDescription = new TextInputBuilder()
            .setCustomId("description")
            .setStyle(TextInputStyle.Paragraph)
            .setLabel("Details")
            .setPlaceholder(
                "Write what you need, what you offer, timeline, and any payment notes."
            )
            .setMinLength(20)
            .setMaxLength(2048)
            .setRequired(false);
        const postThumbnail = new TextInputBuilder()
            .setCustomId("thumbnail")
            .setStyle(TextInputStyle.Short)
            .setLabel("Image URL")
            .setPlaceholder("https://example.com/listing-preview.png")
            .setValue(fetchPost.post_thumbnail ? fetchPost.post_thumbnail : "")
            .setMaxLength(400)
            .setRequired(false);
        const portfolioUrl = new TextInputBuilder()
            .setCustomId("portfolio")
            .setStyle(TextInputStyle.Short)
            .setLabel("Portfolio URL")
            .setPlaceholder("https://example.com/portfolio")
            .setValue(fetchPost.portfolioUrl ? fetchPost.portfolioUrl : "")
            .setMaxLength(400)
            .setRequired(false);

        if (fetchPost.post_title) postTitle.setValue(fetchPost.post_title);
        if (fetchPost.post_description)
            postDescription.setValue(fetchPost.post_description);

        const premiumColour = new TextInputBuilder()
            .setCustomId("colour")
            .setStyle(TextInputStyle.Short)
            .setLabel("Premium Accent")
            .setValue(fetchPost.premium_colour ? fetchPost.premium_colour : "")
            .setMaxLength(10)
            .setRequired(false);

        const postTitleAR =
            new ActionRowBuilder<TextInputBuilder>().addComponents(postTitle);
        const postDescriptionAR =
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                postDescription
            );
        const postThumbnailAR =
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                postThumbnail
            );
        const portfolioUrlAR =
            new ActionRowBuilder<TextInputBuilder>().addComponents(portfolioUrl);

        const premiumColourAR =
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                premiumColour
            );

        // Add Modal
        createdModal.addComponents([
            postTitleAR,
            postDescriptionAR,
            postThumbnailAR,
            portfolioUrlAR,
            premiumColourAR,
        ]);

        // Return Edits
        await interaction.showModal(createdModal);
    }
}
