// Configs
import Colours from "@utils/Colours";

// Dependencies
import Cache from "node-cache";
import {
    type ChatInputCommandInteraction,
    ButtonBuilder,
    ButtonStyle,
    ActionRowBuilder,
    TextDisplayBuilder,
} from "discord.js";

// Functions
import FormatNumber from "format-number";
import GenerateBaseTrivia from "../functions/Containers/GenerateBaseTrivia";
import { addVinyls } from "../functions/ProfileManager";
import { createTriviaSession } from "../functions/TriviaManager";
import { ButtonPrompt } from "@utils/ButtonPrompt";

// Rate Limit
const rateLimit = new Cache({ stdTTL: 180 });

// Export Command
export default async function (interaction: ChatInputCommandInteraction) {
    // Check Limit
    if (rateLimit.has(interaction.user.id)) {
        const ttl = Math.floor(rateLimit.getTtl(interaction.user.id)! / 1000);
        return await interaction.reply({
            content: `You still have to wait until <t:${ttl}:t> (<t:${ttl}:R>) to play again.`,
            flags: ["Ephemeral"],
        });
    }

    // Set Limit
    await interaction.deferReply();
    rateLimit.set(interaction.user.id, true);

    // Create Trivia Session
    const triviaSession = await createTriviaSession(interaction.user.id);

    // Generate Trivia Container
    let triviaObj = GenerateBaseTrivia(triviaSession.session_id);
    if (!triviaObj) return;

    // Send Response
    const triviaMessage = await interaction.editReply({
        components: [triviaObj.triviaContainer],
        flags: "IsComponentsV2",
    });

    // Create Collector
    const answerCollector = await new ButtonPrompt({
        interactionMessage: triviaMessage,
        expectedComponentIds: triviaObj.customIdList,
        expectedUserIds: [interaction.user.id],
        collectorTimeout: 30000,
    }).AwaitPrompt();
    if (!answerCollector) {
        const timeoutTrivia = GenerateBaseTrivia(triviaSession.session_id, {
            descriptionOverride: "This trivia session has timed out.",
            colourOverride: Colours.Orange.Aerospace,
            componentsDisabled: true,
        });
        if (!timeoutTrivia) return;

        return triviaMessage.edit({
            components: [timeoutTrivia.triviaContainer],
        });
    }

    // Variables
    await answerCollector.deferUpdate();
    const selectedIndex = answerCollector.customId.split("_")[2];

    // Create Components
    const componentsList: Array<ButtonBuilder> = [];
    triviaSession.all_answers.forEach((answer, index) => {
        const tempButton = new ButtonBuilder()
            .setCustomId(`VINYLS_TRIVIA_${index}`)
            .setLabel(answer)
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(true);

        if (
            index === Number(selectedIndex) &&
            answer !== triviaSession.correct_answer
        ) {
            tempButton.setStyle(ButtonStyle.Danger);
        }

        if (answer === triviaSession.correct_answer) {
            tempButton.setStyle(ButtonStyle.Success);
        }

        componentsList.push(tempButton);
    });

    const actionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        componentsList
    );

    // Trivia Container Generation
    if (
        triviaSession.all_answers[Number(selectedIndex)] ===
        triviaSession.correct_answer
    ) {
        const newVinyls = await addVinyls(10, interaction.user.id);
        const numFormatter = FormatNumber();

        const correctDisplay = new TextDisplayBuilder().setContent(
            [
                "**New Balance**",
                `${numFormatter(newVinyls.vinylsBalance)} Vinyls`,
            ].join("\n")
        );

        triviaObj = GenerateBaseTrivia(triviaSession.session_id, {
            descriptionOverride: "That's right, you've earned **10 Vinyls**!",
            colourOverride: Colours.Green.Chartreuse,
            componentsOverride: actionRow,
            additionalDescription: correctDisplay,
        });
    } else {
        const incorrectDisplay = new TextDisplayBuilder().setContent(
            [`**Correct Answer**`, `${triviaSession.correct_answer}`].join("\n")
        );

        triviaObj = GenerateBaseTrivia(triviaSession.session_id, {
            descriptionOverride:
                "Sorry, that's incorrect. Better luck next time!",
            colourOverride: Colours.Red.Candy_Apple,
            componentsOverride: actionRow,
            additionalDescription: incorrectDisplay,
        });
    }
    if (!triviaObj) return;

    // Return Final Container
    return await interaction.editReply({
        components: [triviaObj.triviaContainer],
        flags: "IsComponentsV2",
    });
}
