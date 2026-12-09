/* Configs */
import Configuration from "@/Configuration";

/* Dependencies */
import { Command } from "@sapphire/framework";
import { EmbedBuilder, PermissionFlagsBits } from "discord.js";
import Colours from "@utils/Colours";

/* Functions */
import { createModerationNote } from "@/services/ModerationNoteService";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { isProductionGuild } from "@/utils/moderation/guildScope";

export default class extends Command {
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options,
    ) {
        super(context, { ...options });
    }

    public override async registerApplicationCommands(
        registry: Command.Registry,
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                builder
                    .setName("note")
                    .setDescription("Attach a staff note to a user.")
                    .addUserOption((opt) =>
                        opt
                            .setName("user")
                            .setDescription("The user to document.")
                            .setRequired(true),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("content")
                            .setDescription(
                                "The note to record (minimum 10 characters).",
                            )
                            .setRequired(true),
                    )
                    .setDefaultMemberPermissions(
                        PermissionFlagsBits.ManageMessages,
                    ),
            {
                includeWebsiteGuilds: true,
                additionalGuildIds: [Configuration.discordApp.servers.main],
            },
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction,
    ) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        const targetUser = interaction.options.getUser("user", true);
        const rawContent = interaction.options.getString("content", true);
        const trimmed = rawContent.trim();

        // Superuser immunity applies only inside VinDevs-owned guilds; customer
        // guilds must be able to document any member of their own server.
        if (
            isProductionGuild(interaction.guildId) &&
            canManageVinDevsStaff(targetUser.id)
        ) {
            return respondToInteraction(interaction, {
                content: "Superusers cannot be moderated.",
            });
        }

        if (trimmed.length < 10) {
            return respondToInteraction(interaction, {
                content: "Notes must contain at least 10 characters.",
            });
        }

        const truncated = trimmed.slice(0, 1000);
        const noteRecord = await createModerationNote({
            targetId: targetUser.id,
            authorId: interaction.user.id,
            content: truncated,
            guildId: interaction.guildId ?? null,
        });

        const embed = new EmbedBuilder()
            .setColor(Colours.Brand.Mint)
            .setTitle("Moderation Note Recorded")
            .setDescription(truncated)
            .addFields(
                {
                    name: "Subject",
                    value: `${targetUser.username} (${targetUser.id})`,
                    inline: false,
                },
                {
                    name: "Author",
                    value: `${interaction.user.username} (${interaction.user.id})`,
                    inline: false,
                },
                {
                    name: "Reference ID",
                    value: noteRecord.noteId,
                    inline: false,
                },
            );

        return respondToInteraction(interaction, {
            embeds: [embed],
        });
    }
}
