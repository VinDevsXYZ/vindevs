// Dependencies
import formatNum from "format-number";
import {
    TextDisplayBuilder,
    ButtonBuilder,
    ButtonStyle,
    ActionRowBuilder,
    ContainerBuilder,
} from "discord.js";

// Functions
import { FetchPost } from "../PostManager";
import { sanitizeUserText } from "@/utils/textFilter";
import Configuration from "@/Configuration";
import {
    buildMarketplacePreviewMediaGallery,
    resolveMarketplacePortfolioUrl,
    resolveMarketplacePreviewAccent,
} from "./previewShared";

type PreviewConfig = {
    hasButtons?: Boolean;
    colourOverride?: number;
};

export default async function (post_id: string, config?: PreviewConfig) {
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

    // Create Buttons
    const reportButton = new ButtonBuilder()
        .setCustomId("MARKETPLACE_POST_REPORT_" + fetchPost.post_id)
        .setLabel("Report Post")
        .setStyle(ButtonStyle.Danger);
    const removeButton = new ButtonBuilder()
        .setCustomId("MARKETPLACE_POST_REMOVE_" + fetchPost.post_id)
        .setLabel("Remove Post")
        .setStyle(ButtonStyle.Danger);
    const linkButton = new ButtonBuilder()
        .setCustomId("MARKETPLACE_POST_LINK_" + fetchPost.post_id)
        .setLabel("Link")
        .setStyle(ButtonStyle.Success);
    const editConfigButton = new ButtonBuilder()
        .setCustomId("MARKETPLACE_POST_EDITCONFIG_" + fetchPost.post_id)
        .setLabel("Config")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true);
    const ActionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        reportButton,
        removeButton,
        linkButton,
        editConfigButton
    );

    const postFooter = new TextDisplayBuilder().setContent(
        [
            `-# **Author:** <@${fetchPost.author_id}> | **Post ID:** ${fetchPost.post_id}`,
        ].join("\n")
    );

    const portfolioUrl = await resolveMarketplacePortfolioUrl(fetchPost);
    const listingUrl =
        Configuration.webApp.baseUrl && fetchPost.post_id
            ? `${Configuration.webApp.baseUrl.replace(/\/+$/, "")}/marketplace?post=${fetchPost.post_id}`
            : null;
    const quickLinkButtons: ButtonBuilder[] = [];
    if (listingUrl) {
        quickLinkButtons.push(
            new ButtonBuilder()
                .setLabel("Open on Website")
                .setStyle(ButtonStyle.Link)
                .setURL(listingUrl)
        );
    }
    if (portfolioUrl) {
        quickLinkButtons.push(
            new ButtonBuilder()
                .setLabel("View Portfolio")
                .setStyle(ButtonStyle.Link)
                .setURL(portfolioUrl)
        );
    }
    const quickLinksRow =
        quickLinkButtons.length > 0
            ? new ActionRowBuilder<ButtonBuilder>().addComponents(
                  ...quickLinkButtons
              )
            : null;
    // Create Container
    const accent =
        config?.colourOverride ??
        resolveMarketplacePreviewAccent(fetchPost.premium_colour);
    const HomeContainer = new ContainerBuilder().setAccentColor(accent);
    const mediaGallery = buildMarketplacePreviewMediaGallery(
        fetchPost.post_thumbnail
    );

    // Assemble Container
    HomeContainer.addTextDisplayComponents(
        postDescription
    ).addTextDisplayComponents(postFooter);
    if (mediaGallery) {
        HomeContainer.addMediaGalleryComponents(mediaGallery);
    }

    if (quickLinksRow || config?.hasButtons) {
        HomeContainer.addSeparatorComponents((sep) => sep.setSpacing(1));
    }
    if (quickLinksRow) {
        HomeContainer.addActionRowComponents(quickLinksRow);
    }
    if (config?.hasButtons) {
        HomeContainer.addActionRowComponents(ActionRow);
    }

    return HomeContainer;
}
