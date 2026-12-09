// Configs
import Colours from "@utils/Colours";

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
} from "discord.js";

const SeparatorSpacingSize = { Large: 1 };

export default function (config: {
    title: string;
    description?: string;
    additionalFields?: EmbedFields[];
    colourOverride?: number;
}) {
    // Variables
    const mappedFields = config.additionalFields?.map((f) => {
        return `-# **${f.name}:** ${f.value}`;
    });

    // Create Container
    const HomeContainer = new ContainerBuilder().setAccentColor(
        config.colourOverride ?? Colours.Discord.Blurple
    );

    // Create Text
    const ContainerDescription = new TextDisplayBuilder({
        content: [
            `## __${config.title}__`,
            config.description,
            mappedFields?.join("\n"),
        ]
            .filter(Boolean)
            .join("\n"),
    });

    // Assemble Container
    HomeContainer.addTextDisplayComponents(ContainerDescription);

    return HomeContainer;
}

type EmbedFields = {
    name: string;
    value: string;
};
