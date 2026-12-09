/* Configs */
import Colours from "@utils/Colours";
import Configuration from "@/Configuration";

/* Dependencies */
import { Command } from "@sapphire/framework";
import {
    ContainerBuilder,
    TextDisplayBuilder,
    ButtonBuilder,
    ButtonStyle,
    ActionRowBuilder,
    DiscordAPIError,
    RESTJSONErrorCodes,
} from "discord.js";

/* Functions */
import LinkContainer from "@/services/ProfileService/Generators/containers/LinkContainer";
import { fetchProfile } from "@/services/ProfileService/Profiles/Manager";
import { CreateAuthSession } from "@/services/ProfileService/Link/modules/CreateAuthSession";
import { queueRoleSync } from "@/services/ProfileService/Link/modules/UpdateRoles";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import { markInteractionStatus } from "@/services/InteractionLogService";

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
            (builder) =>
                builder
                    .setName("link")
                    .setDescription(
                        "Updates the roles of the user running the command."
                    ),
            {
                includeWebsiteGuilds: true,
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
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        const safeRespond = async (
            payload: Parameters<typeof respondToInteraction>[1]
        ) => {
            try {
                return await respondToInteraction(interaction, payload);
            } catch (error) {
                if (
                    error instanceof DiscordAPIError &&
                    (error.code === RESTJSONErrorCodes.UnknownInteraction ||
                        error.code ===
                            RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged)
                ) {
                    return null;
                }
                throw error;
            }
        };

        try {
            const profileCheck = await fetchProfile(interaction.user.id);

            if (!profileCheck.robloxId) {
                const authSession = await CreateAuthSession(interaction.user.id);
                if (!authSession) {
                    throw new Error("Failed to create auth session");
                }

                const promptCard = new ContainerBuilder()
                    .setAccentColor(Colours.Discord.Blurple)
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(
                            [
                                "### Link Your Roblox Account",
                                "Authorize once to unlock verification-only commands and automatic role syncing.",
                            ].join("\n")
                        ),
                        new TextDisplayBuilder().setContent(
                            [
                                "**Steps**",
                                "1. Open the Roblox authorization window.",
                                "2. Approve the request and return here.",
                                "3. Select *I've Completed Linking* to refresh your status.",
                            ].join("\n")
                        ),
                        new TextDisplayBuilder().setContent(
                            [
                                "**What We Store**",
                                "Only your Roblox ID and Discord ID are stored so we can verify you across guilds.",
                            ].join("\n")
                        )
                    );

                const buttonRow =
                    new ActionRowBuilder<ButtonBuilder>().addComponents(
                        new ButtonBuilder()
                            .setLabel("Open Verification")
                            .setURL(authSession.authLink)
                            .setStyle(ButtonStyle.Link),
                        new ButtonBuilder()
                            .setCustomId("LINKED_REFRESH")
                            .setLabel("I've Completed Linking")
                            .setStyle(ButtonStyle.Primary)
                    );

                promptCard
                    .addSeparatorComponents((sep) => sep.setSpacing(1))
                    .addActionRowComponents(buttonRow);

                const promptResult = await safeRespond({
                    components: [promptCard],
                    flags: ["IsComponentsV2"],
                });
                await markInteractionStatus(
                    interaction.id,
                    promptResult === null ? "expired" : "responded",
                    {
                        summary: "link.prompt_link",
                        result: promptResult === null ? "token_expired" : "sent",
                    }
                );
                return promptResult;
            }

            void queueRoleSync(interaction.user.id, undefined, {
                allowDuringFailover: true,
                profile: profileCheck,
            });

            const refreshRow =
                new ActionRowBuilder<ButtonBuilder>().addComponents(
                    new ButtonBuilder()
                        .setCustomId("LINKED_REFRESH")
                        .setLabel("Refresh Roles")
                        .setStyle(ButtonStyle.Secondary)
                );

            const linkComponent = await LinkContainer(interaction.user.id, {
                titleOverride: "Linked Account",
                buttonsEnabled: true,
                prioritizeDiscordProfile: true,
                profile: profileCheck,
                additionalRows: [refreshRow],
            });
            if (!linkComponent) {
                throw new Error("Failed to generate link summary");
            }

            const linkResult = await safeRespond({
                components: linkComponent,
                flags: ["IsComponentsV2"],
            });
            await markInteractionStatus(
                interaction.id,
                linkResult === null ? "expired" : "responded",
                {
                    summary: "link.updated",
                }
            );
            return linkResult;
        } catch (error) {
            console.error("Failed to process link command:", error);
            const errorResult = await safeRespond({
                content:
                    "We couldn't process your linking request right now. Please try again shortly.",
            });
            await markInteractionStatus(
                interaction.id,
                errorResult === null ? "expired" : "responded",
                {
                    summary: "link.error",
                    error:
                        error instanceof Error ? error.message : String(error),
                }
            );
            return errorResult;
        }
    }
}
