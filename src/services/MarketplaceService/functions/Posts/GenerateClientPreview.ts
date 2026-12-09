// Dependencies
import formatNum from "format-number";
import {
    type Interaction,
    TextDisplayBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder,
    ActionRowBuilder,
    ContainerBuilder,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
} from "discord.js";

const SeparatorSpacingSize = { Large: 1 };

// Functions
import { FillPost } from "../PostManager";
import { resolveAccentColor } from "@/services/MarketplaceService/utils/resolveAccentColor";
import { sanitizeUserText } from "@/utils/textFilter";

export default async function (interaction: Interaction) {
    const guildId = interaction.guildId ?? interaction.guild?.id;
    if (!guildId) {
        throw new Error("Marketplace interactions must be used in a guild.");
    }

    // Fetch Existing Post Data
    const fetchPost = await FillPost(interaction.user.id, guildId);

    // Variables
    const requiredActions_CONTENT: Array<string> = [];
    const requiredActions_PAYMENT: Array<string> = [];
    const paymentLines: string[] = [];

    // Validation
    if (!fetchPost.post_title || fetchPost.post_title.length < 6) {
        requiredActions_CONTENT.push(
            "Add a clear title (min 6 characters)."
        );
    }
    if (!fetchPost.post_description || fetchPost.post_description.length < 20) {
        requiredActions_CONTENT.push(
            "Add a short description (min 20 characters)."
        );
    }

    if (!fetchPost.payment_method) {
        requiredActions_PAYMENT.push(
            "Pick a payment method."
        );
    }

    if (!fetchPost.post_category) {
        requiredActions_CONTENT.push(
            "Pick a category."
        );
    }

    if (!fetchPost.post_role) {
        requiredActions_CONTENT.push("Pick a role.");
    }

    if (
        !fetchPost.payment_usd &&
        !fetchPost.payment_robux &&
        !fetchPost.payment_percentage
    ) {
        requiredActions_PAYMENT.push(
            "Add a payment amount."
        );
    }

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
    const portfolioInfo = fetchPost.portfolioUrl
        ? `**Portfolio**: ${fetchPost.portfolioUrl}`
        : null;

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
            portfolioInfo,
            `## Payment`,
            paymentInfo,
        ].join("\n")
    );

    const revisionNotice =
        fetchPost.post_status === "RevisionsRequired"
            ? new TextDisplayBuilder().setContent(
                  [
                      "## Revisions requested",
                      fetchPost.reviewFeedback?.trim()
                          ? sanitizeUserText(fetchPost.reviewFeedback)
                          : "Update the draft, then resubmit it for staff review.",
                  ].join("\n")
              )
            : null;

    const postFooter = new TextDisplayBuilder().setContent(
        [
            `-# **Author:** ${interaction.user} | **Post ID:** ${fetchPost.post_id}`,
        ].join("\n")
    );

    // Create Buttons
    const editContentButton = new ButtonBuilder()
        .setCustomId("marketplace.button.editcontent")
        .setLabel(
            requiredActions_CONTENT.length > 0
                ? `Edit Content (${requiredActions_CONTENT.length} Remaining)`
                : "Edit Content"
        )
        .setStyle(
            requiredActions_CONTENT.length > 0
                ? ButtonStyle.Danger
                : ButtonStyle.Primary
        );

    const editPaymentButton = new ButtonBuilder()
        .setCustomId("marketplace.button.editpayment")
        .setLabel(
            requiredActions_PAYMENT.length > 0
                ? `Edit Payment (${requiredActions_PAYMENT.length} Remaining)`
                : "Edit Payment"
        )
        .setStyle(
            requiredActions_PAYMENT.length > 0
                ? ButtonStyle.Danger
                : ButtonStyle.Primary
        );
    const submitPostButton = new ButtonBuilder()
        .setCustomId("MARKETPLACE_SUBMIT")
        .setLabel("Submit")
        .setStyle(ButtonStyle.Success)
        .setDisabled(
            requiredActions_CONTENT.length > 0 ||
                requiredActions_PAYMENT.length > 0
        );
    const ActionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        editContentButton,
        editPaymentButton,
        submitPostButton
    );

    const selectedPaymentMethods = fetchPost.payment_method
        ? fetchPost.payment_method
              .split(",")
              .map((value) => value.trim())
              .filter((value) => value.length > 0)
        : [];
    const hasPaymentMethod = (value: string) =>
        selectedPaymentMethods.includes(value);

    // Type Select
    const PostPayment = new StringSelectMenuBuilder()
        .setCustomId("marketplace.select.editpayment")
        .setPlaceholder("Post Payment Methods")
        .setMinValues(1)
        .setMaxValues(4)
        .addOptions(
            new StringSelectMenuOptionBuilder()
                .setLabel("Upfront")
                .setDescription("Full payment before completion.")
                .setValue("Upfront")
                .setDefault(hasPaymentMethod("Upfront")),
            new StringSelectMenuOptionBuilder()
                .setLabel("Partial Upfront")
                .setDescription(
                    "Partial payment before completion, the rest after completion."
                )
                .setValue("Partial Upfront")
                .setDefault(hasPaymentMethod("Partial Upfront")),
            new StringSelectMenuOptionBuilder()
                .setLabel("Upon Completion")
                .setDescription("Full payment after completion.")
                .setValue("Upon Completion")
                .setDefault(hasPaymentMethod("Upon Completion")),
            new StringSelectMenuOptionBuilder()
                .setLabel("Per Task")
                .setDescription("Payment after each task.")
                .setValue("Per Task")
                .setDefault(hasPaymentMethod("Per Task"))
        );
    const PostPaymentRow =
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            PostPayment
        );
    const PostCategory = new StringSelectMenuBuilder()
        .setCustomId("marketplace.select.editcategory")
        .setPlaceholder("Post Category Select")
        .addOptions(
            new StringSelectMenuOptionBuilder()
                .setLabel("For Hire")
                .setDescription("I'm looking to get commissions.")
                .setValue("for-hire")
                .setDefault(fetchPost.post_category === "for-hire"),
            new StringSelectMenuOptionBuilder()
                .setLabel("Hiring")
                .setDescription("I'm looking to hire someone.")
                .setValue("hiring")
                .setDefault(fetchPost.post_category === "hiring")
        );
    const PostCategoryRow =
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            PostCategory
        );

    const PostRole = new StringSelectMenuBuilder()
        .setCustomId("marketplace.select.editrole")
        .setPlaceholder("Post Role Select")
        .addOptions(
            new StringSelectMenuOptionBuilder()
                .setLabel("Scripter")
                .setValue("Scripter")
                .setDefault(fetchPost.post_role === "Scripter"),
            new StringSelectMenuOptionBuilder()
                .setLabel("Builder")
                .setValue("Builder")
                .setDefault(fetchPost.post_role === "Builder"),
            new StringSelectMenuOptionBuilder()
                .setLabel("Modeler")
                .setValue("Modeler")
                .setDefault(fetchPost.post_role === "Modeler"),
            new StringSelectMenuOptionBuilder()
                .setLabel("VFX")
                .setValue("VFX")
                .setDefault(fetchPost.post_role === "VFX"),
            new StringSelectMenuOptionBuilder()
                .setLabel("Animator")
                .setValue("Animator")
                .setDefault(fetchPost.post_role === "Animator"),
            new StringSelectMenuOptionBuilder()
                .setLabel("Graphics Artist")
                .setDescription("3D Graphics.")
                .setValue("Graphics")
                .setDefault(fetchPost.post_role === "Graphics"),
            new StringSelectMenuOptionBuilder()
                .setLabel("Artist")
                .setDescription("2D Art.")
                .setValue("Artist")
                .setDefault(fetchPost.post_role === "Artist"),
            new StringSelectMenuOptionBuilder()
                .setLabel("Clothing Artist")
                .setValue("Clothing")
                .setDefault(fetchPost.post_role === "Clothing"),
            new StringSelectMenuOptionBuilder()
                .setLabel("Sound Artist")
                .setDescription("Voice Actors, Sound Effects, Music Artists.")
                .setValue("Sound")
                .setDefault(fetchPost.post_role === "Sound"),
            new StringSelectMenuOptionBuilder()
                .setLabel("Off-Site Programmer")
                .setDescription("JavaScript, Python, Web Developers.")
                .setValue("Programmer")
                .setDefault(fetchPost.post_role === "Programmer"),
            new StringSelectMenuOptionBuilder()
                .setLabel("Business")
                .setDescription("Investors, Project Managers, Game Designers.")
                .setValue("Business")
                .setDefault(fetchPost.post_role === "Business")
        );
    const PostRoleRow =
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(PostRole);

    // Create Container
    const premiumAccent = resolveAccentColor(fetchPost.premium_colour);
    const HomeContainer = new ContainerBuilder().setAccentColor(
        premiumAccent ?? 0x626c7d
    );
    const mediaGallery = fetchPost.post_thumbnail
        ? new MediaGalleryBuilder().addItems(
              new MediaGalleryItemBuilder()
                  .setURL(fetchPost.post_thumbnail)
                  .setDescription("Marketplace listing image")
          )
        : null;

    // Create Text
    const ContainerDescription = new TextDisplayBuilder({
        content: [
            "## Create a listing",
            "Fill the boxes, check the preview, then submit.",
            "Staff review it before it goes live.",
        ].join("\n"),
    });

    const checklist = new TextDisplayBuilder().setContent(
        [
            "### Draft checklist",
            `Content items left: **${requiredActions_CONTENT.length}**`,
            `Payment items left: **${requiredActions_PAYMENT.length}**`,
            "Use the dropdowns below to fix the missing pieces.",
        ].join("\n")
    );

    // Assemble Container
    HomeContainer.addTextDisplayComponents(ContainerDescription);
    HomeContainer.addTextDisplayComponents(checklist);
    if (revisionNotice) {
        HomeContainer.addSeparatorComponents((sep) =>
            sep.setSpacing(SeparatorSpacingSize.Large)
        );
        HomeContainer.addTextDisplayComponents(revisionNotice);
    }
    HomeContainer.addSeparatorComponents((sep) =>
        sep.setSpacing(SeparatorSpacingSize.Large)
    );
    HomeContainer.addTextDisplayComponents(postDescription);
    if (mediaGallery) {
        HomeContainer.addMediaGalleryComponents(mediaGallery);
    }
    HomeContainer.addTextDisplayComponents(postFooter);
    HomeContainer.addSeparatorComponents((sep) =>
        sep.setSpacing(SeparatorSpacingSize.Large)
    );
    HomeContainer.addActionRowComponents(ActionRow)
        .addActionRowComponents(PostPaymentRow)
        .addActionRowComponents(PostCategoryRow)
        .addActionRowComponents(PostRoleRow);

    return HomeContainer;
}
