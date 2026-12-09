/* Configs */
import Configuration from "@/Configuration";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";

// Dependencies
import { Command } from "@sapphire/framework";
import { PermissionFlagsBits } from "discord.js";
import { Prisma } from "@/utils/prisma";
import ms from "ms";

/* Functions */
import InfractionMessage from "@/services/InfractionService/Generators/containers/InfractionMessage";
import {
    CreateInfraction,
    SendModlog,
} from "@/services/InfractionService/Infractions/Manager";

export default class extends Command {
    /* Constructor */
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options
    ) {
        super(context, { ...options });
    }

    /* Register Command */
    public override async registerApplicationCommands(
        registry: Command.Registry
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) => {
                builder
                    .setName("infrmsg")
                    .setDescription("Generates an infraction message.")
                    .addStringOption((opt) =>
                        opt
                            .setName("id")
                            .setDescription("The ID of the infraction.")
                            .setRequired(true)
                    );
            },
            {
                includeWebsiteGuilds: false,
                additionalGuildIds: [
                    Configuration.discordApp.servers.main,
                ],
            }
        );
    }

    /* Chat Input Run */
    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        await interaction.deferReply();

        const infractionId =
            interaction.options.getString("id", true);

        try {
            const generatedMessage = await InfractionMessage(infractionId);
            if (generatedMessage) {
                return await interaction.editReply({
                    embeds: [generatedMessage],
                });
            }
        } catch (e) {
            console.error("Failed to send infraction messages: " + e);
        }

        return await interaction.editReply(
            "Failed to generate infraction message. Does the infraction exist?"
        );
    }
}
