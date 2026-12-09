import { Command } from "@sapphire/framework";
import type { ApplicationCommandRegistry } from "@sapphire/framework";
import {
    ActionRowBuilder,
    ApplicationCommandType,
    ComponentType,
    ContextMenuCommandInteraction,
    ModalBuilder,
    PermissionFlagsBits,
    TextInputBuilder,
    TextInputStyle,
} from "discord.js";
import type { ButtonComponent } from "discord.js";

export default class extends Command {
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options
    ) {
        super(context, {
            ...options,
            name: "Edit Announcement",
        });
    }

    public override registerApplicationCommands(
        registry: ApplicationCommandRegistry
    ) {
        registry.registerContextMenuCommand((builder) =>
            builder
                .setName("Edit Announcement")
                .setType(ApplicationCommandType.Message)
                .setDMPermission(false)
                .setDefaultMemberPermissions(
                    PermissionFlagsBits.ManageChannels
                )
        );
    }

    public override async contextMenuRun(
        interaction: ContextMenuCommandInteraction
    ) {
        if (!interaction.inGuild()) {
            return interaction.reply({
                content: "This command can only be used inside a guild.",
                ephemeral: true,
            });
        }

        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.ManageChannels
            )
        ) {
            return interaction.reply({
                content: "You need Manage Channels permission to edit announcements.",
                ephemeral: true,
            });
        }

        const channel = interaction.channel;
        if (!channel || !channel.isTextBased()) {
            return interaction.reply({
                content: "Announcements can only be edited in text channels.",
                ephemeral: true,
            });
        }

        const targetMessage = await channel.messages
            .fetch(interaction.targetId)
            .catch(() => null);
        if (!targetMessage) {
            return interaction.reply({
                content: "Unable to fetch the selected message.",
                ephemeral: true,
            });
        }

        const embed = targetMessage.embeds[0];
        if (!embed) {
            return interaction.reply({
                content: "The selected message does not contain an announcement embed.",
                ephemeral: true,
            });
        }

        const detailsField = embed.fields?.find(
            (field) => field.name === "Details"
        );
        const ctaButton = targetMessage.components
            .flatMap((row): unknown[] => {
                const components = (row as { components?: unknown }).components;
                return Array.isArray(components) ? components : [];
            })
            .find(
                (component): component is ButtonComponent =>
                    typeof component === "object" &&
                    component !== null &&
                    "type" in component &&
                    (component as { type?: number }).type ===
                        ComponentType.Button
            );

        const modal = new ModalBuilder()
            .setCustomId(
                `ANNOUNCEMENT_EDIT|${interaction.channelId}|${interaction.targetId}`
            )
            .setTitle("Edit Announcement");

        const titleInput = new TextInputBuilder()
            .setCustomId("title")
            .setLabel("Title")
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setValue(embed.title ?? "");

        const summaryInput = new TextInputBuilder()
            .setCustomId("summary")
            .setLabel("Summary")
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(false)
            .setValue(embed.description ?? "");

        const detailsInput = new TextInputBuilder()
            .setCustomId("details")
            .setLabel("Details")
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(false)
            .setValue(detailsField?.value ?? "");

        const ctaLabelInput = new TextInputBuilder()
            .setCustomId("ctaLabel")
            .setLabel("CTA Label")
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setValue(ctaButton?.label ?? "");

        const ctaUrlInput = new TextInputBuilder()
            .setCustomId("ctaUrl")
            .setLabel("CTA URL")
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setValue(ctaButton?.url ?? "");

        modal.addComponents(
            new ActionRowBuilder<TextInputBuilder>().addComponents(titleInput),
            new ActionRowBuilder<TextInputBuilder>().addComponents(summaryInput),
            new ActionRowBuilder<TextInputBuilder>().addComponents(detailsInput),
            new ActionRowBuilder<TextInputBuilder>().addComponents(ctaLabelInput),
            new ActionRowBuilder<TextInputBuilder>().addComponents(ctaUrlInput)
        );

        return interaction.showModal(modal);
    }
}
