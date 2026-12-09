// Configs
import Colours from "@utils/Colours";

// Dependencies
import { Command } from "@sapphire/framework";
import { EmbedBuilder } from "discord.js";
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
    public override registerApplicationCommands(registry: Command.Registry) {
        registry.registerChatInputCommand((builder) =>
            builder
                .setName("ping")
                .setDescription("Check relevant development statistics.")
        );
    }

    /* Chat Input Run */
    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        try {
            const now = Date.now();
            const roundTrip = now - interaction.createdTimestamp;
            const websocketHeartbeat = Math.round(interaction.client.ws.ping);
            const { readPackage } = await import("read-pkg");
            const pkg = await readPackage();

            const prettyEmbed = new EmbedBuilder()
                .setColor(Colours.Discord.Blurple)
                .setFields(
                    {
                        name: "⬆️ Version List",
                        value: [
                            `**Application:** \`${pkg.version}\``,
                            `**DJS:** \`${pkg.dependencies!["discord.js"]}\``,
                            `**Sapphire:** \`${
                                pkg.dependencies!["@sapphire/framework"]
                            }\``,
                        ].join("\n"),
                    },
                    {
                        name: "📍 Roundtrip Latency",
                        value: `\`${roundTrip}ms\``,
                        inline: true,
                    },
                    {
                        name: "💓 Websocket Heartbeat",
                        value: `\`${websocketHeartbeat}ms\``,
                        inline: true,
                    }
                )
                .setTimestamp();

            await respondToInteraction(interaction, {
                content: null,
                embeds: [prettyEmbed],
            });
            await markInteractionStatus(interaction.id, "responded", {
                summary: "ping.ok",
                roundTrip,
                websocketHeartbeat,
            });
        } catch (error) {
            console.error("Failed to process ping command:", error);
            await respondToInteraction(interaction, {
                content:
                    "We couldn't measure latency right now. Please try again shortly.",
            });
            await markInteractionStatus(interaction.id, "responded", {
                summary: "ping.failed",
                error: error instanceof Error ? error.message : String(error),
            });
        }
    }
}
