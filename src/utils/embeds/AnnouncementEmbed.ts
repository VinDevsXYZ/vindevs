import Colours from "@/utils/Colours";
import {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
} from "discord.js";

export type AnnouncementEmbedOptions = {
    title: string;
    summary?: string | null;
    details?: string | null;
    footer?: string | null;
    color?: string | number | null;
    authorLabel?: string | null;
};

export type AnnouncementComponentsOptions = {
    ctaLabel?: string | null;
    ctaUrl?: string | null;
};

const parseColor = (value?: string | number | null) => {
    if (typeof value === "number") return value;
    if (typeof value === "string") {
        const sanitized = value.startsWith("#")
            ? value.slice(1)
            : value;
        const parsed = Number.parseInt(sanitized, 16);
        if (!Number.isNaN(parsed)) {
            return parsed;
        }
    }
    return Colours.Discord.Blurple;
};

export const buildAnnouncementEmbed = (
    options: AnnouncementEmbedOptions
) => {
    const embed = new EmbedBuilder()
        .setTitle(options.title)
        .setColor(parseColor(options.color));

    if (options.summary) {
        embed.setDescription(options.summary);
    }

    if (options.details) {
        embed.addFields({ name: "Details", value: options.details });
    }

    const footerText =
        [options.footer, options.authorLabel].filter(Boolean).join(" - ") || null;
    if (footerText) {
        embed.setFooter({
            text: footerText,
        });
    }

    return embed;
};

export const buildAnnouncementComponents = (
    options: AnnouncementComponentsOptions
) => {
    if (!options.ctaLabel || !options.ctaUrl) return [];

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setLabel(options.ctaLabel)
            .setURL(options.ctaUrl)
            .setStyle(ButtonStyle.Link)
    );

    return [row];
};
