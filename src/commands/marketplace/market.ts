/* Configs */
import Colours from "@utils/Colours";

/* Dependencies */
import { Command } from "@sapphire/framework";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    TextDisplayBuilder,
} from "discord.js";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import { markInteractionStatus } from "@/services/InteractionLogService";
import { fetchProfile } from "@/services/ProfileService/Profiles/Manager";
import { CreateAuthSession } from "@/services/ProfileService/Link/modules/CreateAuthSession";
import {
    buildMarketplaceDashboard,
    buildMarketplaceTermsPrompt,
} from "@/services/MarketplaceService/functions/GenerateDashboard";
import Configuration from "@/Configuration";

const buildLinkPrompt = (authUrl: string) => {
    const container = new ContainerBuilder().setAccentColor(
        Colours.Discord.Blurple
    );

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            [
                "### Link Roblox Once",
                "You need a linked Roblox account before you can publish marketplace listings.",
            ].join("\n")
        ),
        new TextDisplayBuilder().setContent(
            [
                "**Quick steps**",
                "1) Open the verification link.",
                "2) Approve the request.",
                "3) Click **I've Linked My Account** here.",
            ].join("\n")
        )
    );

    container.addSeparatorComponents((sep) =>
        sep.setSpacing(1)
    );

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setLabel("Open Verification")
            .setStyle(ButtonStyle.Link)
            .setURL(authUrl),
        new ButtonBuilder()
            .setCustomId("LINKED_REFRESH")
            .setLabel("I've Linked My Account")
            .setStyle(ButtonStyle.Primary)
    );

    container.addActionRowComponents(row);

    return container;
};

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
            (builder) => {
                builder
                    .setName("market")
                    .setDescription("Create or manage your marketplace posts.");
            },
            {
                includeWebsiteGuilds: false,
                additionalGuildIds: [Configuration.discordApp.servers.main],
            }
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        try {
            const profile = await fetchProfile(interaction.user.id);
            if (!profile.robloxId) {
                const authSession = await CreateAuthSession(
                    interaction.user.id
                );
                if (!authSession) {
                    const failureResult = await respondToInteraction(
                        interaction,
                        {
                            content:
                                "We couldn't start a Roblox linking session. Please try again in a moment.",
                        }
                    );
                    await markInteractionStatus(
                        interaction.id,
                        failureResult === null ? "expired" : "responded",
                        {
                            summary: "market.auth_session_failed",
                        }
                    );
                    return;
                }

                const prompt = buildLinkPrompt(authSession.authLink);
                const promptResult = await respondToInteraction(interaction, {
                    content: null,
                    components: [prompt],
                    flags: ["IsComponentsV2"],
                });
                await markInteractionStatus(
                    interaction.id,
                    promptResult === null ? "expired" : "responded",
                    {
                        summary: "market.prompt_link",
                        hasDraft: false,
                    }
                );
                return;
            }

            const guildId = interaction.guildId ?? interaction.guild?.id ?? null;
            if (!guildId) {
                const failureResult = await respondToInteraction(
                    interaction,
                    {
                        content:
                            "This command must be used inside a Discord server to access marketplace tools.",
                    }
                );
                await markInteractionStatus(
                    interaction.id,
                    failureResult === null ? "expired" : "responded",
                    {
                        summary: "market.missing_guild",
                    }
                );
                return;
            }

            const termsAcceptedAt =
                (profile as { marketplaceTermsAcceptedAt?: Date | null })
                    .marketplaceTermsAcceptedAt ?? null;
            if (!termsAcceptedAt) {
                const termsPrompt = buildMarketplaceTermsPrompt({});
                const termsResult = await respondToInteraction(interaction, {
                    content: null,
                    components: [termsPrompt],
                    flags: ["IsComponentsV2"],
                });
                await markInteractionStatus(
                    interaction.id,
                    termsResult === null ? "expired" : "responded",
                    {
                        summary: "market.prompt_terms",
                    }
                );
                return;
            }

            const dashboard = await buildMarketplaceDashboard({
                userId: interaction.user.id,
                guildId,
                profile,
            });

            const finalResult = await respondToInteraction(interaction, {
                content: null,
                components: dashboard.components,
                flags: ["IsComponentsV2"],
            });

            await markInteractionStatus(
                interaction.id,
                finalResult === null ? "expired" : "responded",
                {
                    summary: "market.dashboard",
                    draftExists: dashboard.draftExists,
                    draftReady: dashboard.draftReady,
                    draftContentIssues: dashboard.draftContentIssues,
                    draftPaymentIssues: dashboard.draftPaymentIssues,
                    postsCount: dashboard.postsCount,
                    bookmarkCount: dashboard.bookmarkCount,
                    historyCount: dashboard.historyCount,
                }
            );
        } catch (error) {
            console.error("Failed to render marketplace dashboard:", error);
            const fallbackResult = await respondToInteraction(interaction, {
                content:
                    "We couldn't load your marketplace dashboard right now. Please try again shortly.",
            });
            await markInteractionStatus(
                interaction.id,
                fallbackResult === null ? "expired" : "responded",
                {
                    summary: "market.error",
                    error:
                        error instanceof Error ? error.message : String(error),
                }
            );
        }
    }
}
