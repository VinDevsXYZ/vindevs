import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    ButtonInteraction,
    ComponentType,
    EmbedBuilder,
} from "discord.js";
import { createTicket } from "@/services/TicketService";
import { TicketType } from "@/../generated/prisma";

const decodePayload = (customId: string) => {
    const [, encoded] = customId.split(":");
    const json = Buffer.from(encoded, "base64").toString("utf-8");
    return JSON.parse(json) as {
        type: TicketType;
        title: string;
        description: string;
        subjectId?: string;
        attachments?: string[];
        queue?: string;
    };
};

export class TicketConfirmHandler extends InteractionHandler {
    public constructor(ctx: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    public override parse(interaction: ButtonInteraction) {
        if (!interaction.customId.startsWith("ticket_confirm:") && !interaction.customId.startsWith("ticket_cancel:")) return this.none();
        return this.some();
    }

    public async run(interaction: ButtonInteraction) {
        const isCancel = interaction.customId.startsWith("ticket_cancel:");
        const payload = decodePayload(interaction.customId);

        if (isCancel) {
            const cancelledEmbed = new EmbedBuilder()
                .setTitle("Ticket cancelled")
                .setColor("#9ca3af");
            return interaction.update({ content: "Cancelled.", embeds: [cancelledEmbed], components: [] });
        }

        try {
            const ticket = await createTicket({
                type: payload.type,
                title: payload.title,
                description: payload.description,
                createdById: interaction.user.id,
                subjectId: payload.subjectId,
                attachments: payload.attachments ?? [],
                assignedQueue: payload.queue,
            });

            const successEmbed = new EmbedBuilder()
                .setTitle("Ticket submitted")
                .setDescription(payload.description)
                .addFields(
                    { name: "Ticket ID", value: ticket.id },
                    { name: "Type", value: payload.type },
                    { name: "Queue", value: payload.queue ?? "Unassigned" }
                )
                .setColor("#16a34a");

            return interaction.update({
                content: "Ticket created.",
                embeds: [successEmbed],
                components: [],
            });
        } catch (error) {
            console.error("Failed to submit ticket:", error);
            return interaction.update({
                content: "Failed to submit ticket.",
                embeds: [],
                components: [],
            });
        }
    }
}
