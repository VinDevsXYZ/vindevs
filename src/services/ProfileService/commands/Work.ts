// Configs
import Colours from "@utils/Colours";

// Dependencies
import Cache from "node-cache";
import {
    type ChatInputCommandInteraction,
    ContainerBuilder,
    TextDisplayBuilder,
} from "discord.js";

// Functions
import formatNumber from "format-number";
import randomItem from "random-item";
import { randomInt } from "crypto";
import { WorkScenarios } from "../functions/WorkManager";
import { addVinyls } from "../functions/ProfileManager";

// Rate Limit
const rateLimit = new Cache({ stdTTL: 900 });

// Export Command
export default async function (interaction: ChatInputCommandInteraction) {
    // Check Limit
    if (rateLimit.has(interaction.user.id)) {
        const ttl = Math.floor(rateLimit.getTtl(interaction.user.id)! / 1000);
        return await interaction.reply({
            content: `You're still on break until <t:${ttl}:t> (<t:${ttl}:R>)!`,
            flags: ["Ephemeral"],
        });
    }

    // Set Limit
    await interaction.deferReply();
    rateLimit.set(interaction.user.id, true);

    // Variables
    const randomScenario = randomItem(WorkScenarios);
    const randomReward = randomInt(5, 30 + 1);

    // Add Vinyls
    const userProfile = await addVinyls(randomReward, interaction.user.id);
    const formattedVinyls = formatNumber()(userProfile.vinylsBalance);

    // Create Container
    const balanceContainer = new ContainerBuilder().setAccentColor(
        Colours.Discord.Blurple
    );

    const textDisplay = new TextDisplayBuilder().setContent(
        [`### Work: ${randomScenario.scenario}`, randomScenario.outcome].join(
            "\n"
        )
    );
    const rewardDisplay = new TextDisplayBuilder().setContent(
        ["**Reward**", `${randomReward} Vinyls`].join("\n")
    );
    const balanceDisplay = new TextDisplayBuilder().setContent(
        ["**New Balance**", `${formattedVinyls} Vinyls`].join("\n")
    );

    // Assemble Container
    balanceContainer.addTextDisplayComponents([
        textDisplay,
        rewardDisplay,
        balanceDisplay,
    ]);

    // Send Response
    return await interaction.editReply({
        components: [balanceContainer],
        flags: ["IsComponentsV2"],
    });
}
