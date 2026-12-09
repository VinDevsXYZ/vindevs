// Dependencies
import formatNum from "format-number";
import {
    TextDisplayBuilder,
    ButtonBuilder,
    ButtonStyle,
    ActionRowBuilder,
    ContainerBuilder,
} from "discord.js";

const SeparatorSpacingSize = { Large: 1 };

// Functions
import { FetchPost } from "../PostManager";
import { sanitizeUserText } from "@/utils/textFilter";
import {
    buildMarketplacePreviewMediaGallery,
    resolveMarketplacePortfolioUrl,
    resolveMarketplacePreviewAccent,
} from "./previewShared";

export default async function (post_id: string) {
    // Fetch Existing Post Data
    const fetchPost = await FetchPost(post_id);
    if (!fetchPost) return null;

    // Variables
    const paymentLines: Array<string> = [];

    // Payment Lines
    if (fetchPost.payment_method) {
        paymentLines.push(
            `**Payment Method**: *${sanitizeUserText(fetchPost.payment_method)}*`
        );
    }
    if (fetchPost.payment_robux) {
        const formatRobux = formatNum({ prefix: "R$" });
        paymentLines.push(
            `**Robux**: ${formatRobux(Number(fetchPost.payment_robux))}`
        );
    }
    if (fetchPost.payment_usd) {
        const formatUSD = formatNum({ prefix: "$" });
        paymentLines.push(
            `**USD**: ${formatUSD(Number(fetchPost.payment_usd))}`
        );
    }
    if (fetchPost.payment_percentage) {
        paymentLines.push(`**Percentage**: ${fetchPost.payment_percentage}%`);
    }
    const paymentInfo =
        paymentLines.length > 0
            ? paymentLines.join("\n")
            : "`<No Payment Information Provided>`";

    // Create Text Display
    const safeTitle = sanitizeUserText(
        fetchPost.post_title ? fetchPost.post_title : "`<No Post Title Provided>`"
    );
    const safeDescription = sanitizeUserText(
        fetchPost.post_description
            ? fetchPost.post_description
            : "`<No Post Description Provided>`"
    );
    const postDescription = new TextDisplayBuilder().setContent(
        [
            `# ${safeTitle}`,
            `${safeDescription}`,
            fetchPost.portfolioUrl
                ? `**Portfolio**: ${sanitizeUserText(fetchPost.portfolioUrl)}`
                : null,
            `## Payment`,
            paymentInfo,
        ]
            .filter(Boolean)
            .join("\n")
    );

    const postFooter = new TextDisplayBuilder().setContent(
        [
            `-# **Author:** <@${fetchPost.author_id}> | **Post ID:** ${fetchPost.post_id}`,
        ].join("\n")
    );

    const portfolioUrl = await resolveMarketplacePortfolioUrl(fetchPost);
    const portfolioRow = portfolioUrl
        ? new ActionRowBuilder<ButtonBuilder>().addComponents(
              new ButtonBuilder()
                  .setLabel("Open Portfolio")
                  .setStyle(ButtonStyle.Link)
                  .setURL(portfolioUrl)
          )
        : null;

    // Create Buttons
    const approvePostButton = new ButtonBuilder()
        .setCustomId("MARKETPLACE_POST_APPROVE_" + fetchPost.post_id)
        .setLabel("Approve")
        .setStyle(ButtonStyle.Success);
    const requestRevisionsButton = new ButtonBuilder()
        .setCustomId("MARKETPLACE_POST_REQUEST_REVISIONS_" + fetchPost.post_id)
        .setLabel("Request Revisions")
        .setStyle(ButtonStyle.Secondary);
    const rejectPostButton = new ButtonBuilder()
        .setCustomId("MARKETPLACE_POST_REJECT_" + fetchPost.post_id)
        .setLabel("Reject")
        .setStyle(ButtonStyle.Danger);

    const ActionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        approvePostButton,
        requestRevisionsButton,
        rejectPostButton
    );

    const muteButton = new ButtonBuilder()
        .setCustomId("MARKETPLACE_POST_MUTE_" + fetchPost.post_id)
        .setLabel("Marketplace Mute")
        .setStyle(ButtonStyle.Secondary);
    const ehsavinButton = new ButtonBuilder()
        .setCustomId("MARKETPLACE_POST_EHSAVIN_" + fetchPost.post_id)
        .setLabel("Ehsavin Protocol")
        .setStyle(ButtonStyle.Secondary);

    const UtilityRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        muteButton,
        ehsavinButton
    );

    // Create Container
    const HomeContainer = new ContainerBuilder().setAccentColor(
        resolveMarketplacePreviewAccent(fetchPost.premium_colour)
    );
    const mediaGallery = buildMarketplacePreviewMediaGallery(
        fetchPost.post_thumbnail
    );

    // Assemble Container
    HomeContainer.addTextDisplayComponents(postDescription)
        .addTextDisplayComponents(postFooter);

    if (mediaGallery) {
        HomeContainer.addMediaGalleryComponents(mediaGallery);
    }

    HomeContainer
        .addSeparatorComponents((sep) =>
            sep.setSpacing(SeparatorSpacingSize.Large)
        )
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    `**Selected Category**: ${fetchPost.post_category?.toUpperCase()}`,
                    `**Selected Role**: ${fetchPost.post_role}`,
                    `**Origin**: ${fetchPost.origin ?? "Discord"}`,
                    fetchPost.sourceGuildId
                        ? `**Source Guild**: ${fetchPost.sourceGuildId}`
                        : null,
                ]
                    .filter(Boolean)
                    .join("\n")
            )
        );

    if (portfolioRow) {
        HomeContainer.addActionRowComponents(portfolioRow);
    }

    HomeContainer
        .addSeparatorComponents((sep) => sep.setSpacing(SeparatorSpacingSize.Large))
        .addActionRowComponents(ActionRow)
        .addActionRowComponents(UtilityRow);

    return HomeContainer;
}
