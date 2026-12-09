import Colours from "@/utils/Colours";
import { EmbedBuilder } from "discord.js";

type SummaryField = {
    label: string;
    value: string;
};

export const buildModerationSummaryCard = (options: {
    title: string;
    description?: string | null;
    fields?: SummaryField[];
    accentColor?: number;
}) => {
    const embed = new EmbedBuilder()
        .setColor(options.accentColor ?? Colours.Discord.Blurple)
        .setTitle(options.title);

    if (options.description) {
        embed.setDescription(options.description);
    }

    if (options.fields?.length) {
        embed.addFields(
            options.fields.map((field) => ({
                name: field.label,
                value: field.value,
                inline: false,
            }))
        );
    }

    return embed;
};
