/* Configs */
import Configuration from "@/Configuration";

/* Dependencies */
import { Subcommand } from "@sapphire/plugin-subcommands";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";

/* Commands */
import Balance from "@services/ProfileService/commands/Balance";
import Leaderboard from "@services/ProfileService/commands/Leaderboard";
import Gift from "@services/ProfileService/commands/Gift";
import Contracts from "@services/ProfileService/commands/Contracts";
import Quiz from "@services/ProfileService/commands/Quiz";
import Daily from "@services/ProfileService/commands/Daily";
import Duel from "@services/ProfileService/commands/Duel";

export class Vinyls extends Subcommand {
    // Create Constructor
    public constructor(
        context: Subcommand.LoaderContext,
        options: Subcommand.Options
    ) {
        super(context, {
            ...options,
            name: "vinyls",
            subcommands: [
                {
                    name: "balance",
                    chatInputRun: "chatInputBalance",
                },
                {
                    name: "contracts",
                    chatInputRun: "chatInputContracts",
                },
                {
                    name: "quiz",
                    chatInputRun: "chatInputQuiz",
                },
                {
                    name: "daily",
                    chatInputRun: "chatInputDaily",
                },
                {
                    name: "duel",
                    chatInputRun: "chatInputDuel",
                },
                {
                    name: "trivia",
                    chatInputRun: "chatInputQuiz",
                },
                {
                    name: "work",
                    chatInputRun: "chatInputContracts",
                },
                {
                    name: "leaderboard",
                    chatInputRun: "chatInputLeaderboard",
                },
                {
                    name: "gift",
                    chatInputRun: "chatInputGift",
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
                    .setName("vinyls")
                    .setDescription("Vinyls beta commands.")
                    .addSubcommand((command) =>
                        command
                            .setName("balance")
                            .setDescription("Check your Vinyls balance.")
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("contracts")
                            .setDescription("Run contract jobs for Vinyl rewards.")
                            .addIntegerOption((opt) =>
                                opt
                                    .setName("slot")
                                    .setDescription(
                                        "Contract slot number from your daily board (1-3)."
                                    )
                                    .setMinValue(1)
                                    .setMaxValue(3)
                                    .setRequired(false)
                            )
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("quiz")
                            .setDescription("Quick quiz with streak + cooldown rewards.")
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("daily")
                            .setDescription("Claim daily safe/focus/skill reward.")
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("duel")
                            .setDescription(
                                "Challenge another user in a skill duel (no wagers)."
                            )
                            .addUserOption((opt) =>
                                opt
                                    .setName("user")
                                    .setDescription("User to duel.")
                                    .setRequired(true)
                            )
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("trivia")
                            .setDescription("Legacy alias for /vinyls quiz.")
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("work")
                            .setDescription("Legacy alias for /vinyls contracts.")
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("leaderboard")
                            .setDescription("View the Vinyls leaderboard.")
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("gift")
                            .setDescription("Gift Vinyls to another user.")
                            .addUserOption((opt) =>
                                opt
                                    .setName("user")
                                    .setDescription(
                                        "The user to gift the Vinyls to."
                                    )
                                    .setRequired(true)
                            )
                            .addIntegerOption((opt) =>
                                opt
                                    .setName("amount")
                                    .setDescription(
                                        "The amount of Vinyls to send."
                                    )
                                    .setRequired(true)
                            )
                    ),
            {
                includeWebsiteGuilds: true,
                additionalGuildIds: [
                    Configuration.discordApp.servers.main,
                ],
            }
        );
    }

    public async chatInputBalance(
        interaction: Subcommand.ChatInputCommandInteraction
    ) {
        await Balance(interaction);
    }

    public async chatInputContracts(
        interaction: Subcommand.ChatInputCommandInteraction
    ) {
        await Contracts(interaction);
    }

    public async chatInputQuiz(
        interaction: Subcommand.ChatInputCommandInteraction
    ) {
        await Quiz(interaction);
    }

    public async chatInputDaily(
        interaction: Subcommand.ChatInputCommandInteraction
    ) {
        await Daily(interaction);
    }

    public async chatInputDuel(
        interaction: Subcommand.ChatInputCommandInteraction
    ) {
        await Duel(interaction);
    }

    public async chatInputLeaderboard(
        interaction: Subcommand.ChatInputCommandInteraction
    ) {
        await Leaderboard(interaction);
    }

    public async chatInputGift(
        interaction: Subcommand.ChatInputCommandInteraction
    ) {
        await Gift(interaction);
    }
}
