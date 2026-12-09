import { resolveGuildChannelId } from "@/services/GuildService";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";

// Dependencies
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import { type ButtonInteraction } from "discord.js";

export class ButtonHandler extends InteractionHandler {
    // Create Constructor
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    // Interaction ID Check
    public override parse(interaction: ButtonInteraction) {
        if (interaction.customId !== "PARTNERSHIP_DELETE") return this.none();

        return this.some();
    }

    // Interaction Run
    public async run(interaction: ButtonInteraction) {
        await interaction.deferUpdate();

        const archivePayload = {
            content: `-# **Deleted By**: ${interaction.user.username} (${interaction.user.id})`,
            embeds: interaction.message.embeds.slice(0, 1),
        };

        const central = await sendStaffLog("partnerships", archivePayload, {
            sourceGuildId: interaction.guildId,
            sourceChannelId: interaction.channelId,
        });

        if (!central.delivered) {
            const logsChannelId = await resolveGuildChannelId(
                interaction.guildId,
                "partnershipLogs"
            );
            if (!logsChannelId) return;

            const partnershipLogsChannel =
                interaction.client.channels.cache.get(logsChannelId) ??
                (await interaction.client.channels
                    .fetch(logsChannelId)
                    .catch(() => null));

            if (partnershipLogsChannel?.isSendable()) {
                await partnershipLogsChannel.send({
                    content: archivePayload.content,
                    embeds: archivePayload.embeds,
                });
            }
        }

        await interaction.deleteReply();
    }
}
