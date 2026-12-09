/* Configs */
import Configuration from "@/Configuration";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import Colours from "@/utils/Colours";

// Dependencies
import { Command } from "@sapphire/framework";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    ModalBuilder,
    PermissionFlagsBits,
    TextInputBuilder,
    TextInputStyle,
} from "discord.js";
import { TicketType } from "@/../generated/prisma";

export default class extends Command {
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options
    ) {
        super(context, { ...options });
    }

    public override async registerApplicationCommands(
        registry: Command.Registry
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                builder
                    .setName("ticket")
                    .setDescription("Open the ticket creator (interactive form).")
                    .setDefaultMemberPermissions(
                        PermissionFlagsBits.SendMessages
                    ),
            {
                includeWebsiteGuilds: true,
                additionalGuildIds: [Configuration.discordApp.servers.main],
            }
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        const hero = new EmbedBuilder()
            .setTitle("Create Ticket")
            .setDescription(
                "Open the ticket form to submit fraud reports, user reports, appeals, admissions, or marketplace tickets."
            )
            .setColor(Colours.Discord.Blurple);

        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId("TICKET_OPEN_MODAL")
                .setLabel("Open Ticket Form")
                .setStyle(ButtonStyle.Primary)
        );

        return respondToInteraction(interaction, {
            embeds: [hero],
            components: [row],
        });
    }
}
