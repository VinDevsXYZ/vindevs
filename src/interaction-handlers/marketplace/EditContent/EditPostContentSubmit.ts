// Dependencies
import { sanitizeUserText } from "@/utils/textFilter";
import { Prisma } from "@utils/prisma";
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import { type ModalSubmitInteraction } from "discord.js";
import { EDITABLE_MARKETPLACE_POST_STATUSES } from "@/services/MarketplaceService/constants";

export class ModalHandler extends InteractionHandler {
    // Create Constructor
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.ModalSubmit,
        });
    }

    // Interaction ID Check
    public override parse(interaction: ModalSubmitInteraction) {
        if (interaction.customId !== "marketplace.modal.editcontent") {
            return this.none();
        }

        return this.some();
    }

    // Interaction Run
    public async run(interaction: ModalSubmitInteraction) {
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
        const postTitle = interaction.fields.getTextInputValue("title");
        const postDescription = interaction.fields.getTextInputValue("description");
        const imageUrl = interaction.fields.getTextInputValue("thumbnail");
        const portfolioUrl = interaction.fields.getTextInputValue("portfolio");
        const premiumColour = interaction.fields.getTextInputValue("colour");

        // Update Data
        const updateData: any = {};
        const validationIssues: string[] = [];

        // Validate Data
        const { default: Validator } = await import("validator");
        const sanitizedTitle = sanitizeUserText(postTitle).trim();
        if (!postTitle.trim()) {
            updateData.post_title = "";
        } else if (
            Validator.isLength(sanitizedTitle, { min: 6, max: 50 })
        ) {
            updateData.post_title = sanitizedTitle;
        } else {
            validationIssues.push("Title must be 6-50 characters.");
        }

        const sanitizedDescription = sanitizeUserText(postDescription).trim();
        if (!postDescription.trim()) {
            updateData.post_description = "";
        } else if (sanitizedDescription.length <= 2048) {
            updateData.post_description = sanitizedDescription;
        } else {
            validationIssues.push("Details must be 2048 characters or fewer.");
        }

        const normalizedImageUrl = imageUrl.trim();
        if (!normalizedImageUrl) {
            updateData.post_thumbnail = "";
        } else if (
            Validator.isURL(normalizedImageUrl, {
                protocols: ["http", "https"],
                require_protocol: true,
            })
        ) {
            updateData.post_thumbnail = normalizedImageUrl;
        } else {
            validationIssues.push("Image URL must use http or https.");
        }

        const normalizedPortfolioUrl = portfolioUrl.trim();
        if (!normalizedPortfolioUrl) {
            updateData.portfolioUrl = "";
            updateData.attachedPortfolioId = null;
        } else if (
            Validator.isURL(normalizedPortfolioUrl, {
                protocols: ["http", "https"],
                require_protocol: true,
            })
        ) {
            updateData.portfolioUrl = normalizedPortfolioUrl;
            updateData.attachedPortfolioId = null;
        } else {
            validationIssues.push("Portfolio URL must use http or https.");
        }

        const normalizedColour = premiumColour.trim();
        if (!normalizedColour) {
            updateData.premium_colour = "";
        } else if (/^#?[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(normalizedColour)) {
            updateData.premium_colour = normalizedColour.startsWith("#")
                ? normalizedColour
                : `#${normalizedColour}`;
        } else {
            validationIssues.push("Premium accent must be a valid hex colour.");
        }

        if (validationIssues.length) {
            await interaction.followUp({
                content: validationIssues.join("\n"),
                flags: ["Ephemeral"],
            });
            return;
        }

        if (!Object.keys(updateData).length) {
            await interaction.followUp({
                content: "No changes were saved. Please check your title/description and try again.",
                flags: ["Ephemeral"],
            });
            return;
        }

        // Update Post
        await Prisma.marketplacePost.update({
            where: {
                post_id: fetchPost.post_id,
            },
            data: updateData,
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
