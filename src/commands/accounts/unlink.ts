/* Configs */
import Colours from "@utils/Colours";
import Configuration from "@/Configuration";

/* Dependencies */
import { Command } from "@sapphire/framework";

/* Functions */
import LinkContainer from "@/services/ProfileService/Generators/containers/LinkContainer";
import { Unlink } from "@/services/ProfileService/Link/modules/Unlink";
import { UpdateRoles } from "@/services/ProfileService/Link/modules/UpdateRoles";
import { fetchProfile } from "@/services/ProfileService/Profiles/Manager";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";

export default class extends Command {
    /* Constructor */
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options,
    ) {
        super(context, { ...options });
    }

    /* Register Command */
    public override async registerApplicationCommands(
        registry: Command.Registry,
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                builder
                    .setName("unlink")
                    .setDescription("Unlink your Roblox account."),
            {
                includeWebsiteGuilds: true,
                additionalGuildIds: [Configuration.discordApp.servers.main],
            },
        );
    }

    /* Chat Input Run */
    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction,
    ) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        try {
            const profileCheck = await fetchProfile(interaction.user.id);

            if (!profileCheck.robloxId) {
                return respondToInteraction(interaction, {
                    content: "You do not have a linked Roblox account.",
                });
            }

            await Unlink(interaction.user.id);

            await UpdateRoles(interaction.user.id, undefined, {
                allowDuringFailover: true,
                profile: { robloxId: null },
            });

            const linkComponent = await LinkContainer(interaction.user.id, {
                titleOverride: "Account Unlinked",
                colorOverride: Colours.Red.Candy_Apple,
                prioritizeDiscordProfile: true,
                profile: { robloxId: null },
            });
            if (!linkComponent) {
                throw new Error("Failed to render link component");
            }

            return respondToInteraction(interaction, {
                components: linkComponent,
                flags: ["IsComponentsV2"],
            });
        } catch (error) {
            console.error("Failed to unlink account:", error);
            return respondToInteraction(interaction, {
                content:
                    "An unexpected error occurred while unlinking your account. Please try again.",
            });
        }
    }
}
