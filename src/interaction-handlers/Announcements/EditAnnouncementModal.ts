import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import type { ModalSubmitInteraction, TextChannel } from "discord.js";
import {
    buildAnnouncementComponents,
    buildAnnouncementEmbed,
} from "@/utils/embeds/AnnouncementEmbed";

export class ModalHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.ModalSubmit,
        });
    }

    public override parse(interaction: ModalSubmitInteraction) {
        if (!interaction.customId.startsWith("ANNOUNCEMENT_EDIT")) {
            return this.none();
        }

        return this.some();
    }

    public async run(interaction: ModalSubmitInteraction) {
        try {
            const [, channelId, messageId] = interaction.customId.split("|");
            if (!channelId || !messageId) {
                return interaction.reply({
                    content: "Unable to resolve the original message.",
                    ephemeral: true,
                });
            }

            const channel = interaction.client.channels.cache.get(channelId) as
                | TextChannel
                | undefined;
            const textChannel = channel ?? ((await interaction.client.channels
                .fetch(channelId)
                .catch(() => null)) as TextChannel | null);

            if (!textChannel || !textChannel.isTextBased()) {
                return interaction.reply({
                    content: "Cannot edit announcements outside text channels.",
                    ephemeral: true,
                });
            }

            const message = await textChannel.messages
                .fetch(messageId)
                .catch(() => null);
            if (!message) {
                return interaction.reply({
                    content: "The original announcement could not be found.",
                    ephemeral: true,
                });
            }

            const title = interaction.fields.getTextInputValue("title").trim();
            const summary = interaction.fields
                .getTextInputValue("summary")
                .trim();
            const details = interaction.fields
                .getTextInputValue("details")
                .trim();
            const ctaLabel = interaction.fields
                .getTextInputValue("ctaLabel")
                .trim();
            const ctaUrl = interaction.fields
                .getTextInputValue("ctaUrl")
                .trim();

            const existingEmbed = message.embeds[0];
            const embed = buildAnnouncementEmbed({
                title: title || existingEmbed?.title || "Announcement",
                summary: summary || existingEmbed?.description || null,
                details: details || null,
                footer: existingEmbed?.footer?.text ?? null,
                color: existingEmbed?.color ?? undefined,
            });

            const components = buildAnnouncementComponents({
                ctaLabel: ctaLabel || undefined,
                ctaUrl: ctaUrl || undefined,
            });

            await message.edit({
                embeds: [embed],
                components,
            });

            return interaction.reply({
                content: "Announcement updated.",
                ephemeral: true,
            });
        } catch (error) {
            console.error("Failed to edit announcement:", error);
            return interaction.reply({
                content: "Failed to update the announcement.",
                ephemeral: true,
            });
        }
    }
}
