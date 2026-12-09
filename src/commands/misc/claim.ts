import Configuration from "@/Configuration";
import { markInteractionStatus } from "@/services/InteractionLogService";
import { claimVinDevsMemberPremium } from "@/services/VinDevsPremiumClaimService";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import { Command } from "@sapphire/framework";
import { DiscordAPIError, RESTJSONErrorCodes } from "discord.js";

const formatDiscordTimestamp = (date: Date | null, style: "F" | "R" = "F") =>
    date ? `<t:${Math.floor(date.getTime() / 1000)}:${style}>` : "No expiry";

const verifyMembership = async (
    interaction: Command.ChatInputCommandInteraction
) => {
    const guildId = Configuration.discordApp.servers.main;
    if (interaction.guildId === guildId && interaction.member) {
        return "eligible" as const;
    }

    try {
        const guild =
            interaction.client.guilds.cache.get(guildId) ??
            (await interaction.client.guilds.fetch(guildId));
        await guild.members.fetch(interaction.user.id);
        return "eligible" as const;
    } catch (error) {
        if (
            error instanceof DiscordAPIError &&
            Number(error.code) === RESTJSONErrorCodes.UnknownMember
        ) {
            return "ineligible" as const;
        }
        console.error("Failed to verify VinDevs membership:", error);
        return "unavailable" as const;
    }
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
            (builder) =>
                builder
                    .setName("claim")
                    .setDescription(
                        "Claim three months of Premium as a VinDevs member."
                    ),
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

        const membership = await verifyMembership(interaction);
        if (membership === "ineligible") {
            await respondToInteraction(interaction, {
                content:
                    "This Premium claim is only available to current VinDevs members.",
            });
            await markInteractionStatus(interaction.id, "responded", {
                summary: "claim.ineligible",
            });
            return;
        }
        if (membership === "unavailable") {
            await respondToInteraction(interaction, {
                content:
                    "We couldn't verify your VinDevs membership right now. Please try again shortly.",
            });
            await markInteractionStatus(interaction.id, "responded", {
                summary: "claim.membership_unavailable",
            });
            return;
        }

        try {
            const result = await claimVinDevsMemberPremium({
                userId: interaction.user.id,
                guildId: Configuration.discordApp.servers.main,
            });

            if (result.status === "already_claimed") {
                await respondToInteraction(interaction, {
                    content: result.expiresAt
                        ? `You already claimed this VinDevs Premium offer. Your claimed benefits expire ${formatDiscordTimestamp(result.expiresAt)}.`
                        : "You already claimed this VinDevs Premium offer.",
                });
                await markInteractionStatus(interaction.id, "responded", {
                    summary: "claim.duplicate",
                    claimedAt: result.claimedAt?.toISOString() ?? null,
                    expiresAt: result.expiresAt?.toISOString() ?? null,
                });
                return;
            }

            await respondToInteraction(interaction, {
                content: result.expiresAt
                    ? `Premium has been activated. Your three-month VinDevs benefit expires ${formatDiscordTimestamp(result.expiresAt)} (${formatDiscordTimestamp(result.expiresAt, "R")}).`
                    : "Your VinDevs Premium claim was recorded. Your existing no-expiry Premium access remains active.",
            });
            await markInteractionStatus(interaction.id, "responded", {
                summary: "claim.success",
                claimedAt: result.claimedAt.toISOString(),
                benefitStartsAt: result.benefitStartsAt.toISOString(),
                expiresAt: result.expiresAt?.toISOString() ?? null,
            });
        } catch (error) {
            console.error("Failed to process VinDevs Premium claim:", error);
            await respondToInteraction(interaction, {
                content:
                    "We couldn't complete your Premium claim right now. Please try again shortly.",
            });
            await markInteractionStatus(interaction.id, "responded", {
                summary: "claim.failed",
                error: error instanceof Error ? error.message : String(error),
            });
        }
    }
}
