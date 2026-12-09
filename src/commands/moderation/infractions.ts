/* Configs */
import Configuration from "@/Configuration";

/* Dependencies */
import { ChatInputCommandInteraction, PermissionFlagsBits } from "discord.js";
import { Subcommand } from "@sapphire/plugin-subcommands";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";

/* Commands */
import { CheckInfractions } from "@/services/InfractionService/Infractions/commands/CheckInfractions";
import { CheckStaffInterventions } from "@/services/InfractionService/Infractions/commands/CheckStaffInterventions";
import { RemoveInfraction } from "@/services/InfractionService/Infractions/commands/RemoveInfraction";
import { ViewInfraction } from "@/services/InfractionService/Infractions/commands/ViewInfraction";

export class VinylsInfractionsCommand extends Subcommand {
    // Create Constructor
    public constructor(
        context: Subcommand.LoaderContext,
        options: Subcommand.Options
    ) {
        super(context, {
            ...options,
            name: "infractions",
            subcommands: [
                {
                    name: "check",
                    chatInputRun: "checkCmd",
                },
                {
                    name: "view",
                    chatInputRun: "viewCmd",
                },
                {
                    name: "remove",
                    chatInputRun: "removeCmd",
                },
                {
                    name: "staff",
                    chatInputRun: "staffCmd",
                },
            ],
        });
    }

    // Register Command
    async registerApplicationCommands(registry: Subcommand.Registry) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                builder
                    .setName("infractions")
                    .setDescription("Infraction-related commands.")
                    .addSubcommand((command) =>
                        command
                            .setName("check")
                            .setDescription("Check a user's infractions.")
                            .addUserOption((opt) =>
                                opt
                                    .setName("user")
                                    .setDescription(
                                        "The user to check infractions of."
                                    )
                                    .setRequired(true)
                            )
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("view")
                            .setDescription("View a specific infraction.")
                            .addStringOption((opt) =>
                                opt
                                    .setName("id")
                                    .setDescription(
                                        "The ID of the infraction to view."
                                    )
                                    .setRequired(true)
                            )
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("remove")
                            .setDescription("Remove a specific infraction.")
                            .addStringOption((opt) =>
                                opt
                                    .setName("id")
                                    .setDescription(
                                        "The ID of the infraction to remove."
                                    )
                                    .setRequired(true)
                            )
                            .addStringOption((opt) =>
                                opt
                                    .setName("reason")
                                    .setDescription(
                                        "The reason for removing the infraction."
                                    )
                            )
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("staff")
                            .setDescription(
                                "View coaching and counseling records for a user."
                            )
                            .addUserOption((opt) =>
                                opt
                                    .setName("user")
                                    .setDescription(
                                        "The user to check staff interventions for."
                                    )
                                    .setRequired(true)
                            )
                    )
                    .setDefaultMemberPermissions(
                        PermissionFlagsBits.ManageMessages
                    ),
            {
                includeWebsiteGuilds: true,
                additionalGuildIds: [
                    Configuration.discordApp.servers.main,
                ],
            }
        );
    }

    public async checkCmd(interaction: ChatInputCommandInteraction) {
        await CheckInfractions(interaction);
    }

    public async viewCmd(interaction: ChatInputCommandInteraction) {
        await ViewInfraction(interaction);
    }

    public async removeCmd(interaction: ChatInputCommandInteraction) {
        await RemoveInfraction(interaction);
    }

    public async staffCmd(interaction: ChatInputCommandInteraction) {
        await CheckStaffInterventions(interaction);
    }
}
