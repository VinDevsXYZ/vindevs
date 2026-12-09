import { Command } from "@sapphire/framework";
import type { ApplicationCommandRegistry } from "@sapphire/framework";
import {
    ApplicationCommandType,
    ContextMenuCommandInteraction,
    MessageContextMenuCommandInteraction,
    PermissionFlagsBits,
} from "discord.js";
import { buildPurgeSelectionRows } from "@/services/PurgeService";

export default class extends Command {
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options
    ) {
        super(context, {
            ...options,
            name: "Purge Message Context",
        });
    }

    public override registerApplicationCommands(
        registry: ApplicationCommandRegistry
    ) {
        registry.registerContextMenuCommand((builder) =>
            builder
                .setName("Purge")
                .setType(ApplicationCommandType.Message)
                .setDMPermission(false)
                .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        );
    }

    public override async contextMenuRun(
        interaction: ContextMenuCommandInteraction
    ) {
        const messageInteraction =
            interaction as MessageContextMenuCommandInteraction;

        if (!interaction.inGuild()) {
            return interaction.reply({
                content: "This command can only be used inside a guild.",
                ephemeral: true,
            });
        }

        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.ManageMessages
            )
        ) {
            return interaction.reply({
                content: "You need Manage Messages permission to use purge.",
                ephemeral: true,
            });
        }

        const channel = interaction.channel;
        if (!channel || !channel.isTextBased() || !("messages" in channel)) {
            return interaction.reply({
                content: "Purge requires a text channel context.",
                ephemeral: true,
            });
        }

        // Use resolved context-menu payload to avoid an extra API fetch and
        // reduce interaction timeout risk.
        const targetMessage = messageInteraction.targetMessage ?? null;
        if (!targetMessage) {
            return interaction.reply({
                content: "Unable to fetch the selected message.",
                ephemeral: true,
            });
        }

        return interaction.reply({
            content: [
                `Purge panel for [selected message](${targetMessage.url}).`,
                `Default target user: <@${targetMessage.author.id}>`,
                "Select a purge type below. You'll get a confirmation with the amount of messages found before deletion.",
            ].join("\n"),
            components: buildPurgeSelectionRows(channel.id, targetMessage.author.id),
            ephemeral: true,
            allowedMentions: {
                users: [],
            },
        });
    }
}
