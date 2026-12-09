import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    DiscordAPIError,
    RESTJSONErrorCodes,
    type ButtonInteraction,
} from "discord.js";
import { enrollInEvent, enrollInGiveaway } from "@/services/PromotionService";

const parseEnroll = (customId: string) => {
    if (customId.startsWith("PROMOTION_GIVEAWAY_ENROLL_")) {
        const giveawayId = customId.replace("PROMOTION_GIVEAWAY_ENROLL_", "");
        if (!giveawayId) return null;
        return { type: "giveaway" as const, id: giveawayId };
    }
    if (customId.startsWith("PROMOTION_EVENT_ENROLL_")) {
        const eventId = customId.replace("PROMOTION_EVENT_ENROLL_", "");
        if (!eventId) return null;
        return { type: "event" as const, id: eventId };
    }
    return null;
};

const formatTimestamp = (date?: Date | null) => {
    if (!date) return null;
    const unix = Math.floor(date.getTime() / 1000);
    return `<t:${unix}:F>`;
};

export class ButtonHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    public override parse(interaction: ButtonInteraction) {
        return parseEnroll(interaction.customId) ? this.some() : this.none();
    }

    public async run(interaction: ButtonInteraction) {
        const payload = parseEnroll(interaction.customId);
        if (!payload) return;

        try {
            await interaction.deferReply({ flags: ["Ephemeral"] });
        } catch (error) {
            if (
                error instanceof DiscordAPIError &&
                error.code === RESTJSONErrorCodes.UnknownInteraction
            ) {
                return;
            }
            throw error;
        }

        try {
            if (payload.type === "giveaway") {
                const result = await enrollInGiveaway({
                    giveawayId: payload.id,
                    userId: interaction.user.id,
                    guildId: interaction.guildId ?? null,
                });
                if (result.status === "closed") {
                    await interaction.editReply({
                        content: `Enrollment is closed for this giveaway. Total enrollments: ${result.totalEnrollments}.`,
                    });
                    return;
                }
                if (result.status === "already") {
                    await interaction.editReply({
                        content: `You're already enrolled in this giveaway. Total enrollments: ${result.totalEnrollments}.`,
                    });
                    return;
                }

                const startLine = result.giveaway.startAt
                    ? `Starts ${formatTimestamp(result.giveaway.startAt)}`
                    : null;
                await interaction.editReply({
                    content: [
                        `You're enrolled in **${result.giveaway.title}**.`,
                        startLine ?? "Good luck!",
                        `Total enrollments: ${result.totalEnrollments}.`,
                    ]
                        .filter(Boolean)
                        .join("\n"),
                });
                return;
            }

            const result = await enrollInEvent({
                eventId: payload.id,
                userId: interaction.user.id,
                guildId: interaction.guildId ?? null,
            });
            if (result.status === "closed") {
                await interaction.editReply({
                    content: `Enrollment is closed for this event. Total enrollments: ${result.totalEnrollments}.`,
                });
                return;
            }
            if (result.status === "already") {
                await interaction.editReply({
                    content: `You're already enrolled in this event. Total enrollments: ${result.totalEnrollments}.`,
                });
                return;
            }

            const startLine = result.event.startAt
                ? `Starts ${formatTimestamp(result.event.startAt)}`
                : null;
            await interaction.editReply({
                content: [
                    `You're enrolled in **${result.event.title}**.`,
                    startLine ?? "We'll see you there!",
                    `Total enrollments: ${result.totalEnrollments}.`,
                ]
                    .filter(Boolean)
                    .join("\n"),
            });
        } catch (error) {
            const message =
                error instanceof Error ? error.message : "Enrollment failed.";
            await interaction.editReply({
                content: message,
            });
        }
    }
}
