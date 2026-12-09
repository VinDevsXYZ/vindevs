// Configs
import Colours from "@utils/Colours";

// Dependencies
import Cache from "node-cache";
import {
    type ChatInputCommandInteraction,
    ContainerBuilder,
    TextDisplayBuilder,
    ButtonBuilder,
    ButtonStyle,
    ActionRowBuilder,
} from "discord.js";

const SeparatorSpacingSize = { Large: 1 };

// Functions
import formatNumber from "format-number";
import { ButtonPrompt } from "@utils/ButtonPrompt";
import {
    fetchProfile,
    addVinyls,
    removeVinyls,
} from "../functions/ProfileManager";

// Rate Limit
const rateLimit = new Cache({ stdTTL: 43200 }); // 12 Hours

// Export Command
export default async function (interaction: ChatInputCommandInteraction) {
    // Check Limit
    if (rateLimit.has(interaction.user.id)) {
        const ttl = Math.floor(rateLimit.getTtl(interaction.user.id)! / 1000);
        return await interaction.reply({
            content: `You still have to wait until <t:${ttl}:t> (<t:${ttl}:R>) to gift another user.`,
            flags: ["Ephemeral"],
        });
    }

    // Variables
    const vinylsRecipient = interaction.options.getUser("user", true);
    const vinylsAmount = interaction.options.getInteger("amount", true);
    if (!vinylsRecipient || !vinylsAmount) return;

    // Fetch Profile
    const userProfile = await fetchProfile(interaction.user.id);

    // Check Amount
    if (userProfile.vinylsBalance < vinylsAmount) {
        return await interaction.reply({
            content: "You do not have enough Vinyls to gift that amount.",
            flags: ["Ephemeral"],
        });
    }

    // Defer Reply
    await interaction.deferReply();

    // Format Vinyls
    const formatVinylsAmount = formatNumber()(vinylsAmount);
    const formatFinalVinyls = formatNumber()(
        userProfile.vinylsBalance - vinylsAmount
    );

    // Create Container
    const confirmationContainer = new ContainerBuilder().setAccentColor(
        Colours.Discord.Blurple
    );

    const textDisplay = new TextDisplayBuilder().setContent(
        [
            "### Gift Vinyls",
            `Are you sure you want to gift **${formatVinylsAmount} Vinyls** to \`${vinylsRecipient.username}\`?`,
            `You'll have **${formatFinalVinyls} Vinyls** left after this transaction.`,
        ].join("\n")
    );

    // Create Buttons
    const declineButton = new ButtonBuilder()
        .setCustomId("DECLINE")
        .setLabel("Decline")
        .setStyle(ButtonStyle.Danger);
    const confirmButton = new ButtonBuilder()
        .setCustomId("CONFIRM")
        .setLabel("Confirm")
        .setStyle(ButtonStyle.Success);
    const confirmationActionRow =
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            declineButton,
            confirmButton
        );

    // Assemble Container
    confirmationContainer
        .addTextDisplayComponents(textDisplay)
        .addSeparatorComponents((sep) =>
            sep.setSpacing(SeparatorSpacingSize.Large)
        )
        .addActionRowComponents(confirmationActionRow);

    // Send Response
    const promptMessage = await interaction.editReply({
        components: [confirmationContainer],
        flags: ["IsComponentsV2"],
    });

    // Create Confirmation Prompt
    const confirmationPrompt = await new ButtonPrompt({
        interactionMessage: promptMessage,
        expectedComponentIds: ["DECLINE", "CONFIRM"],
        expectedUserIds: [interaction.user.id],
        collectorTimeout: 15000,
    }).AwaitPrompt();

    // Confirmation Timeout
    if (!confirmationPrompt) {
        const timeoutMessage = new ContainerBuilder()
            .setAccentColor(Colours.Orange.Aerospace)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "### Gift Vinyls",
                        "The gift confirmation has expired.",
                    ].join("\n")
                )
            );

        return await promptMessage.edit({
            components: [timeoutMessage],
        });
    }

    // Defer Update
    await confirmationPrompt.deferUpdate();
    let confirmationMessage = new ContainerBuilder()
        .setAccentColor(Colours.Red.Candy_Apple)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    "### Gift Vinyls",
                    "The gift confirmation has successfully been declined.",
                ].join("\n")
            )
        );

    // Prompt Confirm
    if (confirmationPrompt.customId === "CONFIRM") {
        if (userProfile.vinylsBalance < vinylsAmount) {
            // Missing Amount
            return await confirmationPrompt.reply({
                content: "You do not have enough Vinyls to gift that amount.",
                flags: ["Ephemeral"],
            });
        }

        // Set Vinyls
        await removeVinyls(vinylsAmount, interaction.user.id);
        await addVinyls(vinylsAmount, vinylsRecipient.id);

        // Create Confirmation  Message
        confirmationMessage = new ContainerBuilder()
            .setAccentColor(Colours.Green.Chartreuse)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "### Gift Vinyls",
                        `You have successfully gifted **${formatVinylsAmount} Vinyls** to \`${vinylsRecipient.username}\`.`,
                        `You now have **${formatFinalVinyls} Vinyls** left.`,
                    ].join("\n")
                )
            );
    }

    // Set Limit
    rateLimit.set(interaction.user.id, true);

    // Return Confirmation
    return await confirmationPrompt.editReply({
        components: [confirmationMessage],
    });
}
