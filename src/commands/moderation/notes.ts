/* Configs */
import Configuration from "@/Configuration";

/* Dependencies */
import { Command } from "@sapphire/framework";
import { EmbedBuilder, PermissionFlagsBits } from "discord.js";
import Colours from "@utils/Colours";

/* Functions */
import {
    fetchModerationNotes,
    countModerationNotes,
} from "@/services/ModerationNoteService";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";

const NOTES_PER_PAGE = 5;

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
                    .setName("notes")
                    .setDescription("View moderation notes for a user.")
                    .addUserOption((opt) =>
                        opt
                            .setName("user")
                            .setDescription("The user to inspect.")
                            .setRequired(true),
                    )
                    .addIntegerOption((opt) =>
                        opt
                            .setName("page")
                            .setDescription("Page of notes to view.")
                            .setMinValue(1),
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
        const page = Math.max(1, interaction.options.getInteger("page") ?? 1);
        const skip = (page - 1) * NOTES_PER_PAGE;

        const [notes, totalCount] = await Promise.all([
            fetchModerationNotes(targetUser.id, {
                guildId: interaction.guildId,
                skip,
                take: NOTES_PER_PAGE,
            }),
            countModerationNotes(targetUser.id, interaction.guildId),
        ]);

        if (!notes.length) {
            return respondToInteraction(interaction, {
                content:
                    page === 1
                        ? "No notes recorded for that user."
                        : "No notes were found for that page.",
            });
        }

        const embed = new EmbedBuilder()
            .setColor(Colours.Brand.Mint)
            .setTitle("Moderation Notes")
            .setDescription(
                [
                    `Subject: ${targetUser.username} (${targetUser.id})`,
                    `Page ${page} of ${Math.ceil(totalCount / NOTES_PER_PAGE) || 1}`,
                ].join("\n"),
            );

        notes.forEach((note) => {
            const created = Math.floor(note.createdAt.getTime() / 1000);
            const updated = Math.floor(note.updatedAt.getTime() / 1000);
            const updatedText =
                note.updatedAt.getTime() !== note.createdAt.getTime()
                    ? `Last Updated: <t:${updated}:F>`
                    : null;

            embed.addFields({
                name: `Reference: ${note.noteId}`,
                value: [
                    `Author: <@${note.authorId}> (${note.authorId})`,
                    `Created: <t:${created}:F>`,
                    updatedText,
                    "",
                    note.content,
                ]
                    .filter(Boolean)
                    .join("\n"),
                inline: false,
            });
        });

        return respondToInteraction(interaction, {
            embeds: [embed],
        });
    }
}
