// Configs
import Colours from "@utils/Colours";

// Dependencies
import {
    ContainerBuilder,
    TextDisplayBuilder,
    ButtonBuilder,
    ButtonStyle,
    ActionRowBuilder,
} from "discord.js";

// Functions
import { fetchTriviaSession } from "../TriviaManager";

// Export Default Function
export default function (
    sessionid: string,
    config?: {
        descriptionOverride?: string;
        colourOverride?: number;
        componentsOverride?: ActionRowBuilder<ButtonBuilder>;
        additionalDescription?: TextDisplayBuilder;
        componentsDisabled?: Boolean;
    }
) {
    // Fetch Trivia Session
    const triviaSession = fetchTriviaSession(sessionid);
    if (!triviaSession) return;

    // Create Container
    const triviaContainer = new ContainerBuilder().setAccentColor(
        config?.colourOverride ? config.colourOverride : Colours.Discord.Blurple
    );

    // Create Text Display
    const topTextDisplay = new TextDisplayBuilder().setContent(
        [
            `## Trivia Session`,
            config?.descriptionOverride
                ? config.descriptionOverride
                : "Answer correctly to win **10 Vinyls**!",
        ].join("\n")
    );
    const bottomTextDisplay = new TextDisplayBuilder().setContent(
        ["**Question**", triviaSession.question_title].join("\n")
    );

    // Generate Components
    const componentsList: Array<ButtonBuilder> = [];
    const customIdList: Array<string> = [];
    triviaSession.all_answers.forEach((answer, index) => {
        componentsList.push(
            new ButtonBuilder()
                .setCustomId(`VINYLS_TRIVIA_${index}`)
                .setLabel(answer)
                .setStyle(ButtonStyle.Primary)
        );
        customIdList.push(`VINYLS_TRIVIA_${index}`);
    });
    const actionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        componentsList
    );

    // Assemble Container
    triviaContainer
        .addTextDisplayComponents(topTextDisplay)
        .addTextDisplayComponents(bottomTextDisplay);

    if (config?.additionalDescription) {
        triviaContainer.addTextDisplayComponents(config.additionalDescription);
    }

    if (!config?.componentsDisabled) {
        triviaContainer
            .addSeparatorComponents((sep) => sep.setSpacing(2))
            .addActionRowComponents(
                config?.componentsOverride
                    ? config.componentsOverride
                    : actionRow
            );
    }

    // Return Container
    return {
        triviaContainer,
        customIdList,
    };
}
