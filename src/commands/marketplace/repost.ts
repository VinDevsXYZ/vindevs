/* Dependencies */
import { Command } from "@sapphire/framework";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import { markInteractionStatus } from "@/services/InteractionLogService";
import { fetchProfile } from "@/services/ProfileService/Profiles/Manager";
import {
    buildMarketplaceRepostPrompt,
    buildMarketplaceTermsPrompt,
} from "@/services/MarketplaceService/functions/GenerateDashboard";
import Configuration from "@/Configuration";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";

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
                    .setName("repost")
                    .setDescription(
                        "Repost one of your approved marketplace listings."
                    );
            },
            {
                includeWebsiteGuilds: true,
                additionalGuildIds: [
                    Configuration.discordApp.servers.main,
                ],
            }
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        try {
            const guildId = interaction.guildId ?? interaction.guild?.id ?? null;
            if (!guildId) {
                const failureResult = await respondToInteraction(interaction, {
                    content:
                        "This command must be used inside a Discord server to access marketplace tools.",
                });
                await markInteractionStatus(
                    interaction.id,
                    failureResult === null ? "expired" : "responded",
                    {
                        summary: "market.repost.missing_guild",
                    }
                );
                return;
            }

            const profile = await fetchProfile(interaction.user.id);
            if (!profile.robloxId) {
                const failureResult = await respondToInteraction(interaction, {
                    content:
                        "Link your Roblox account with `/market` before reposting marketplace listings.",
                });
                await markInteractionStatus(
                    interaction.id,
                    failureResult === null ? "expired" : "responded",
                    {
                        summary: "market.repost.prompt_link",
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
                        summary: "market.repost.prompt_terms",
                    }
                );
                return;
            }

            const view = await buildMarketplaceRepostPrompt({
                userId: interaction.user.id,
                guildId,
            });
            const result = await respondToInteraction(interaction, {
                content: null,
                components: [view.container],
                flags: ["IsComponentsV2"],
            });
            await markInteractionStatus(
                interaction.id,
                result === null ? "expired" : "responded",
                {
                    summary: "market.repost.dashboard",
                    approvedCount: view.approvedCount,
                    hasOptions: view.hasOptions,
                }
            );
        } catch (error) {
            console.error("Failed to render marketplace repost prompt:", error);
            const fallbackResult = await respondToInteraction(interaction, {
                content:
                    "We couldn't load your repost options right now. Please try again shortly.",
            });
            await markInteractionStatus(
                interaction.id,
                fallbackResult === null ? "expired" : "responded",
                {
                    summary: "market.repost.error",
                    error:
                        error instanceof Error ? error.message : String(error),
                }
            );
        }
    }
}
