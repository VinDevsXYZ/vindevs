// Configs
import Colours from "@utils/Colours";

// Dependencies
import {
    type ChatInputCommandInteraction,
    ContainerBuilder,
    TextDisplayBuilder,
} from "discord.js";

// Functions
import { fetchVinylsBalance } from "../functions/ProfileManager";

// Export Command
export default async function (interaction: ChatInputCommandInteraction) {
    await interaction.deferReply();

    // Fetch Vinyls
    const vinylsAmount = await fetchVinylsBalance(interaction.user.id);

    // Create Container
    const balanceContainer = new ContainerBuilder().setAccentColor(
        Colours.Discord.Blurple
    );

    const textDisplay = new TextDisplayBuilder().setContent(
        [
            "### Vinyls Balance",
            `You currently have **${vinylsAmount} Vinyls**.`,
            "Trade Vinyls for VinTokens on the VinDevs website.",
        ].join("\n")
    );

    // Assemble Container
    balanceContainer.addTextDisplayComponents(textDisplay);

    // Send Response
    return await interaction.editReply({
        components: [balanceContainer],
        flags: ["IsComponentsV2"],
    });
}
