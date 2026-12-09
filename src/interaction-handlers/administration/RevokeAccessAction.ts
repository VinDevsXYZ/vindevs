import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import {
    ActionRowBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    type ButtonInteraction,
    type StringSelectMenuInteraction,
} from "discord.js";
import { canManageVinDevsStaff } from "@/services/GuildService";

const buildReasonModal = (customId: string, title: string) => {
    const modal = new ModalBuilder().setCustomId(customId).setTitle(title);
    const reasonInput = new TextInputBuilder()
        .setCustomId("reason")
        .setLabel("Reason (required)")
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(512);
    modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(reasonInput)
    );
    return modal;
};

export class ButtonHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            // Explicit names keep the two pieces in this file from colliding
            // on the shared file-derived store name.
            name: "revokeAccessButton",
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    public override parse(interaction: ButtonInteraction) {
        if (!interaction.customId.startsWith("SUPERUSER_REVOKE_LICENSE:")) {
            return this.none();
        }
        return this.some();
    }

    public async run(interaction: ButtonInteraction) {
        const [, targetId] = interaction.customId.split(":");
        if (!targetId) {
            return interaction.reply({
                content: "Missing target user.",
                ephemeral: true,
            });
        }

        if (!canManageVinDevsStaff(interaction.user.id)) {
            return interaction.reply({
                content: "Only superusers can revoke seller badges.",
                ephemeral: true,
            });
        }

        if (canManageVinDevsStaff(targetId)) {
            return interaction.reply({
                content: "Superuser roles cannot be revoked.",
                ephemeral: true,
            });
        }

        const modal = buildReasonModal(
            `SUPERUSER_REVOKE_LICENSE_MODAL:${targetId}`,
            "Revoke Seller Badge"
        );
        return interaction.showModal(modal);
    }
}

export class SelectHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            name: "revokeAccessSelect",
            interactionHandlerType: InteractionHandlerTypes.SelectMenu,
        });
    }

    public override parse(interaction: StringSelectMenuInteraction) {
        if (!interaction.customId.startsWith("SUPERUSER_REVOKE_SKILL:")) {
            return this.none();
        }
        if (!interaction.values.length) return this.none();
        return this.some();
    }

    public async run(interaction: StringSelectMenuInteraction) {
        const [, targetId] = interaction.customId.split(":");
        const skillKey = interaction.values[0];
        if (!targetId || !skillKey) {
            return interaction.reply({
                content: "Missing target or skill role.",
                ephemeral: true,
            });
        }

        if (!canManageVinDevsStaff(interaction.user.id)) {
            return interaction.reply({
                content: "Only superusers can revoke skill roles.",
                ephemeral: true,
            });
        }

        if (canManageVinDevsStaff(targetId)) {
            return interaction.reply({
                content: "Superuser roles cannot be revoked.",
                ephemeral: true,
            });
        }

        const modal = buildReasonModal(
            `SUPERUSER_REVOKE_SKILL_MODAL:${targetId}:${skillKey}`,
            "Revoke Skill Role"
        );
        return interaction.showModal(modal);
    }
}
