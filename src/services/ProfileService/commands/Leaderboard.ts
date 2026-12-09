// Configs
import Colours from "@utils/Colours";

// Dependencies
import {
    type ChatInputCommandInteraction,
    ContainerBuilder,
    TextDisplayBuilder,
} from "discord.js";

// Functions
import formatNumber from "format-number";
import { fetchTopVinyls } from "../functions/ProfileManager";

// Export Command
export default async function (interaction: ChatInputCommandInteraction) {
    await interaction.deferReply();

    // Variables
    const numberFormatter = formatNumber();

    // Fetch Vinyls
    const vinylsAmount = await fetchTopVinyls();

    // Format Vinyls
    const formatVinylsPromises = vinylsAmount.map(async (value, index) => {
        const userId =
            interaction.client.users.cache.get(value.discordId) ||
            (await interaction.client.users.fetch(value.discordId));

        let rankDisplay;
        if (index === 0) {
            rankDisplay = "🥇";
        } else if (index === 1) {
            rankDisplay = "🥈";
        } else if (index === 2) {
            rankDisplay = "🥉";
        } else {
            rankDisplay = `:number_${index + 1}:`;
        }

        return `${rankDisplay} **${userId.username}** - ${numberFormatter(
            value.vinylsBalance
        )} Vinyls`;
    });
    const formatVinyls = await Promise.all(formatVinylsPromises);

    // Create Container
    const balanceContainer = new ContainerBuilder().setAccentColor(
        Colours.Orange.Gold
    );

    const textDisplay = new TextDisplayBuilder().setContent(
        [
            "### 🏆 Vinyls Leaderboard 🏆",
            "The ***TOP 10*** Vinyl Holders",
        ].join("\n")
    );
    const leaderboardDisplay = new TextDisplayBuilder().setContent(
        [`**Rankings**`, formatVinyls.join("\n")].join("\n")
    );

    // Assemble Container
    balanceContainer.addTextDisplayComponents(textDisplay, leaderboardDisplay);

    // Send Response
    return await interaction.editReply({
        components: [balanceContainer],
        flags: ["IsComponentsV2"],
    });
}
