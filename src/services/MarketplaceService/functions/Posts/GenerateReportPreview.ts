// Configs
import Colours from "@utils/Colours";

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
} from "./previewShared";

export default async function (
    post_id: string,
    reporting_user: {
        name: string;
        id: string;
    }
) {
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

    // Create Buttons
    const ignoreReportButton = new ButtonBuilder()
        .setCustomId("MARKETPLACE_POST_IGNORE_" + fetchPost.post_id)
        .setLabel("Mark Handled")
        .setStyle(ButtonStyle.Secondary);
    const removePostButton = new ButtonBuilder()
        .setCustomId("MARKETPLACE_POST_REMOVE_" + fetchPost.post_id)
        .setLabel("Remove Post")
        .setStyle(ButtonStyle.Danger);

    const ActionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        ignoreReportButton,
        removePostButton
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
        Colours.Red.Candy_Apple
    );
    const mediaGallery = buildMarketplacePreviewMediaGallery(
        fetchPost.post_thumbnail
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

    // Assemble Container
    HomeContainer.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            [
                `## __REPORTED POST__`,
                `-# **REPORTED BY:** ${reporting_user.name} (${reporting_user.id})`,
                `-# **REPORT REASON:** ${
                    fetchPost.reported_reason ?? "`<No Reason Provided>`"
                }`,
            ].join("\n")
        )
    )
        .addTextDisplayComponents(postDescription)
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
                    `**Post Category**: ${fetchPost.post_category?.toUpperCase()}`,
                    `**Post Role**: ${fetchPost.post_role}`,
                ].join("\n")
            )
        )
        .addActionRowComponents(ActionRow)
        .addActionRowComponents(UtilityRow);

    if (portfolioRow) {
        HomeContainer.addActionRowComponents(portfolioRow);
    }

    return HomeContainer;
}
