import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
} from "discord.js";
import Colours from "@/utils/Colours";

const formatTimestamp = (date?: Date | null) => {
    if (!date) return null;
    const unix = Math.floor(date.getTime() / 1000);
    return `<t:${unix}:F>`;
};

const buildScheduleLine = (startAt?: Date | null, endAt?: Date | null) => {
    const parts = [];
    const startLabel = formatTimestamp(startAt);
    const endLabel = formatTimestamp(endAt);
    if (startLabel) parts.push(`Starts: ${startLabel}`);
    if (endLabel) parts.push(`Ends: ${endLabel}`);
    return parts.length ? parts.join("\n") : "Schedule: Live now";
};

export const buildGiveawayEmbed = (options: {
    title: string;
    prize: string;
    winnersCount: number;
    splitWinners: boolean;
    entriesPerPremium: number;
    startAt?: Date | null;
    endAt?: Date | null;
    hostGuildName?: string | null;
    thumbnailUrl?: string | null;
}) => {
    const embed = new EmbedBuilder()
        .setTitle(`Giveaway: ${options.title}`)
        .setDescription("Click the button below to enroll.")
        .setColor(Colours.Orange.Gold)
        .addFields(
            { name: "Prize", value: options.prize, inline: false },
            {
                name: "Winners",
                value: `${options.winnersCount} ${
                    options.splitWinners ? "(split prize)" : ""
                }`.trim(),
                inline: true,
            },
            {
                name: "Premium entries",
                value: `${options.entriesPerPremium}x entries`,
                inline: true,
            },
            {
                name: "Schedule",
                value: buildScheduleLine(options.startAt, options.endAt),
                inline: false,
            }
        );

    if (options.hostGuildName) {
        embed.setFooter({ text: `Hosted by ${options.hostGuildName}` });
    }
    if (options.thumbnailUrl) {
        embed.setThumbnail(options.thumbnailUrl);
    }

    return embed;
};

export const buildEventEmbed = (options: {
    title: string;
    eventType: string;
    prize?: string | null;
    winnersCount?: number | null;
    splitWinners: boolean;
    startAt?: Date | null;
    endAt?: Date | null;
    hostGuildName?: string | null;
    thumbnailUrl?: string | null;
}) => {
    const fields = [
        { name: "Event type", value: options.eventType, inline: true },
        {
            name: "Schedule",
            value: buildScheduleLine(options.startAt, options.endAt),
            inline: false,
        },
    ];

    if (options.prize) {
        fields.unshift({ name: "Prize", value: options.prize, inline: false });
    }

    if (typeof options.winnersCount === "number") {
        fields.push({
            name: "Winners",
            value: `${options.winnersCount} ${
                options.splitWinners ? "(split prize)" : ""
            }`.trim(),
            inline: true,
        });
    }

    const embed = new EmbedBuilder()
        .setTitle(`Event: ${options.title}`)
        .setDescription("Click the button below to enroll.")
        .setColor(Colours.Blue.Azure)
        .addFields(fields);

    if (options.hostGuildName) {
        embed.setFooter({ text: `Hosted by ${options.hostGuildName}` });
    }
    if (options.thumbnailUrl) {
        embed.setThumbnail(options.thumbnailUrl);
    }

    return embed;
};

export const buildPromotionComponents = (
    type: "giveaway" | "event",
    promotionId: string
) => {
    const customId =
        type === "giveaway"
            ? `PROMOTION_GIVEAWAY_ENROLL_${promotionId}`
            : `PROMOTION_EVENT_ENROLL_${promotionId}`;
    return [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setLabel("Click to enroll")
                .setStyle(ButtonStyle.Primary)
                .setCustomId(customId)
        ),
    ];
};
