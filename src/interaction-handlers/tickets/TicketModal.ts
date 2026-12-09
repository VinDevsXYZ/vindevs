import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    ButtonInteraction,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ModalSubmitInteraction,
    ActionRowBuilder,
    EmbedBuilder,
    ButtonBuilder,
    ButtonStyle,
} from "discord.js";
import { TicketType } from "@/../generated/prisma";
import { ticketTypeList } from "@/services/TicketTypeOptions";

const buildTicketModal = () => {
    const modal = new ModalBuilder()
        .setCustomId("TICKET_MODAL")
        .setTitle("Create Ticket");

    const typeInput = new TextInputBuilder()
        .setCustomId("ticket_type")
        .setLabel("Type (Fraud/User_Report/Appeal/Admissions/Marketplace)")
        .setPlaceholder("e.g., Fraud")
        .setStyle(TextInputStyle.Short)
        .setRequired(true);
    const titleInput = new TextInputBuilder()
        .setCustomId("ticket_title")
        .setLabel("Title")
        .setStyle(TextInputStyle.Short)
        .setRequired(true);
    const descInput = new TextInputBuilder()
        .setCustomId("ticket_description")
        .setLabel("Description")
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true);
    const subjectInput = new TextInputBuilder()
        .setCustomId("ticket_subject")
        .setLabel("Subject User ID (optional)")
        .setStyle(TextInputStyle.Short)
        .setRequired(false);
    const queueInput = new TextInputBuilder()
        .setCustomId("ticket_queue")
        .setLabel("Queue (management/fraud/moderators/admissions/marketplace)")
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

    modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(typeInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(titleInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(descInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(subjectInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(queueInput)
    );
    return modal;
};

const normalizeType = (raw: string): TicketType | null => {
    const value = raw.trim().toUpperCase().replace(/[\s-]+/g, "_");
    return ticketTypeList.includes(value as TicketType) ? (value as TicketType) : null;
};

export class TicketModalHandler extends InteractionHandler {
    public constructor(ctx: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
        super(ctx, {
            ...options,
            // Explicit names keep the two pieces in this file from colliding
            // on the shared file-derived store name.
            name: "ticketModalOpenButton",
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    public override parse(interaction: ButtonInteraction) {
        if (interaction.customId !== "TICKET_OPEN_MODAL") return this.none();
        return this.some();
    }

    public async run(interaction: ButtonInteraction) {
        return interaction.showModal(buildTicketModal());
    }
}

export class TicketModalSubmitHandler extends InteractionHandler {
    public constructor(ctx: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
        super(ctx, {
            ...options,
            name: "ticketModalSubmit",
            interactionHandlerType: InteractionHandlerTypes.ModalSubmit,
        });
    }

    public override parse(interaction: ModalSubmitInteraction) {
        if (interaction.customId !== "TICKET_MODAL") return this.none();
        return this.some();
    }

    public async run(interaction: ModalSubmitInteraction) {
        const typeInput = interaction.fields.getTextInputValue("ticket_type");
        const title = interaction.fields.getTextInputValue("ticket_title");
        const description = interaction.fields.getTextInputValue("ticket_description");
        const subject = interaction.fields.getTextInputValue("ticket_subject");
        const queue = interaction.fields.getTextInputValue("ticket_queue");

        const type = normalizeType(typeInput);
        if (!type) {
            return interaction.reply({
                content: "Invalid type. Use one of: Fraud, User_Report, Appeal, Admissions, Marketplace.",
                ephemeral: true,
            });
        }

        const payload = {
            type,
            title,
            description,
            subjectId: subject?.trim().length ? subject.trim() : undefined,
            attachments: [] as string[],
            queue: queue?.trim().length ? queue.trim() : undefined,
        };

        const previewEmbed = new EmbedBuilder()
            .setTitle("Ticket Preview")
            .setDescription(description)
            .addFields(
                { name: "Title", value: title },
                { name: "Type", value: type },
                { name: "Queue", value: payload.queue ?? "Unassigned" },
                {
                    name: "Subject",
                    value: payload.subjectId ?? "N/A",
                }
            )
            .setFooter({ text: "Confirm to submit this ticket." });

        const encoded = Buffer.from(JSON.stringify(payload)).toString("base64");
        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(`ticket_confirm:${encoded}`)
                .setLabel("Submit Ticket")
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId(`ticket_cancel:${encoded}`)
                .setLabel("Cancel")
                .setStyle(ButtonStyle.Secondary)
        );

        return interaction.reply({
            content: "Review your ticket before submission:",
            embeds: [previewEmbed],
            components: [row],
            ephemeral: true,
        });
    }
}
