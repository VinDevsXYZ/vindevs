import { Subcommand } from "@sapphire/plugin-subcommands";
import { PermissionFlagsBits } from "discord.js";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import { canManageVinDevsStaff } from "@/services/GuildService";

export default class extends Subcommand {
    public constructor(
        context: Subcommand.LoaderContext,
        options: Subcommand.Options
    ) {
        super(context, {
            ...options,
            name: "superuser",
            subcommands: [
                {
                    name: "giveaway_panel",
                    chatInputRun: "chatInputGiveawayPanel",
                },
            ],
        });
    }

    public override async registerApplicationCommands(
        registry: Subcommand.Registry
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                builder
                    .setName("superuser")
                    .setDescription("Superuser-only utility commands.")
                    .setDefaultMemberPermissions(
                        PermissionFlagsBits.Administrator
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("giveaway_panel")
                            .setDescription(
                                "Create an engagement giveaway panel for bot or website actions."
                            )
                    ),
            { includeWebsiteGuilds: true }
        );
    }

    public async chatInputGiveawayPanel(
        interaction: Subcommand.ChatInputCommandInteraction
    ) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        if (!canManageVinDevsStaff(interaction.user.id)) {
            await respondToInteraction(interaction, {
                content: "Only superusers can use this command.",
            });
            return;
        }

        const [{ createGiveawayPanelSession }, { buildGiveawaySourcePrompt }] =
            await Promise.all([
                import("@/services/EngagementGiveawayService"),
                import("@/services/EngagementGiveawayService/panel"),
            ]);
        const session = createGiveawayPanelSession(interaction.user.id);
        await respondToInteraction(interaction, buildGiveawaySourcePrompt(session));
    }
}
