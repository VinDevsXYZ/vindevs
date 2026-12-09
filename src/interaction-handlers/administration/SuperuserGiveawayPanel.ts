import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ButtonInteraction,
    type ModalSubmitInteraction,
    type StringSelectMenuInteraction,
} from "discord.js";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    clearGiveawayPanelSession,
    createEngagementGiveaway,
    type EngagementGiveawayTriggerKey,
    getGiveawayPanelSession,
    parseEngagementGiveawayExpiryInput,
    updateGiveawayPanelSession,
} from "@/services/EngagementGiveawayService";
import {
    buildGiveawayConfigModal,
    buildGiveawayConfigPrompt,
    buildGiveawayDmPrompt,
    buildGiveawaySourcePrompt,
    buildGiveawayTargetPrompt,
    buildGiveawayTriggerPrompt,
} from "@/services/EngagementGiveawayService/panel";

const isValidSnowflake = (value: string) => /^\d{17,20}$/.test(value);

const withOwnedSession = async (
    interaction:
        | ButtonInteraction
        | StringSelectMenuInteraction
        | ModalSubmitInteraction,
    sessionId: string
) => {
    if (!canManageVinDevsStaff(interaction.user.id)) {
        await interaction.reply({
            content: "Only superusers can use this panel.",
            ephemeral: true,
        });
        return null;
    }

    const session = getGiveawayPanelSession(sessionId);
    if (!session) {
        await interaction.reply({
            content: "That giveaway builder session expired. Run /superuser giveaway_panel again.",
            ephemeral: true,
        });
        return null;
    }

    if (session.ownerId !== interaction.user.id) {
        await interaction.reply({
            content: "Only the superuser who opened this panel can continue it.",
            ephemeral: true,
        });
        return null;
    }

    return session;
};

export class SuperuserGiveawayButtonHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            name: "superuser-giveaway-button",
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    public override parse(interaction: ButtonInteraction) {
        if (!interaction.customId.startsWith("SUPERUSER_GIVEAWAY_")) {
            return this.none();
        }
        return this.some();
    }

    public async run(interaction: ButtonInteraction) {
        if (interaction.customId.startsWith("SUPERUSER_GIVEAWAY_SOURCE:")) {
            const [, sessionId, source] = interaction.customId.split(":");
            const session = sessionId
                ? await withOwnedSession(interaction, sessionId)
                : null;
            if (!session) return;
            const next = updateGiveawayPanelSession(session.id, {
                source: source === "WEBSITE" ? "WEBSITE" : "BOT",
                page: 0,
                targetKey: undefined,
                targetLabel: undefined,
                triggerKey: undefined,
                dmWinners: undefined,
            });
            if (!next) {
                await interaction.reply({
                    content: "That giveaway builder session expired.",
                    ephemeral: true,
                });
                return;
            }
            await interaction.update(buildGiveawayTargetPrompt(next));
            return;
        }

        if (interaction.customId.startsWith("SUPERUSER_GIVEAWAY_PAGE:")) {
            const [, sessionId, direction] = interaction.customId.split(":");
            const session = sessionId
                ? await withOwnedSession(interaction, sessionId)
                : null;
            if (!session) return;
            const page = Math.max(
                0,
                (session.page || 0) + (direction === "prev" ? -1 : 1)
            );
            const next = updateGiveawayPanelSession(session.id, { page });
            if (!next) {
                await interaction.reply({
                    content: "That giveaway builder session expired.",
                    ephemeral: true,
                });
                return;
            }
            await interaction.update(buildGiveawayTargetPrompt(next));
            return;
        }

        if (interaction.customId.startsWith("SUPERUSER_GIVEAWAY_BACK:")) {
            const [, sessionId, stage] = interaction.customId.split(":");
            const session = sessionId
                ? await withOwnedSession(interaction, sessionId)
                : null;
            if (!session) return;

            if (stage === "source") {
                const next = updateGiveawayPanelSession(session.id, {
                    source: undefined,
                    page: 0,
                    targetKey: undefined,
                    targetLabel: undefined,
                    triggerKey: undefined,
                    dmWinners: undefined,
                });
                if (next) {
                    await interaction.update(buildGiveawaySourcePrompt(next));
                }
                return;
            }

            if (stage === "target") {
                const next = updateGiveawayPanelSession(session.id, {
                    triggerKey: undefined,
                    dmWinners: undefined,
                });
                if (next) {
                    await interaction.update(buildGiveawayTargetPrompt(next));
                }
                return;
            }

            if (stage === "trigger") {
                const next = updateGiveawayPanelSession(session.id, {
                    triggerKey: undefined,
                    dmWinners: undefined,
                });
                if (next) {
                    await interaction.update(buildGiveawayTriggerPrompt(next));
                }
                return;
            }

            if (stage === "dm") {
                const next = updateGiveawayPanelSession(session.id, {
                    dmWinners: undefined,
                });
                if (next) {
                    await interaction.update(buildGiveawayDmPrompt(next));
                }
                return;
            }
        }

        if (interaction.customId.startsWith("SUPERUSER_GIVEAWAY_DM:")) {
            const [, sessionId, choice] = interaction.customId.split(":");
            const session = sessionId
                ? await withOwnedSession(interaction, sessionId)
                : null;
            if (!session) return;
            const next = updateGiveawayPanelSession(session.id, {
                dmWinners: choice === "yes",
            });
            if (!next) {
                await interaction.reply({
                    content: "That giveaway builder session expired.",
                    ephemeral: true,
                });
                return;
            }
            await interaction.update(buildGiveawayConfigPrompt(next));
            return;
        }

        if (interaction.customId.startsWith("SUPERUSER_GIVEAWAY_CONFIG:")) {
            const [, sessionId] = interaction.customId.split(":");
            const session = sessionId
                ? await withOwnedSession(interaction, sessionId)
                : null;
            if (!session) return;
            await interaction.showModal(buildGiveawayConfigModal(session));
            return;
        }

        if (interaction.customId.startsWith("SUPERUSER_GIVEAWAY_CANCEL:")) {
            const [, sessionId] = interaction.customId.split(":");
            const session = sessionId
                ? await withOwnedSession(interaction, sessionId)
                : null;
            if (!session) return;
            clearGiveawayPanelSession(session.id);
            await interaction.update({
                content: "Engagement giveaway builder cancelled.",
                components: [],
            });
        }
    }
}

export class SuperuserGiveawaySelectHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            name: "superuser-giveaway-select",
            interactionHandlerType: InteractionHandlerTypes.SelectMenu,
        });
    }

    public override parse(interaction: StringSelectMenuInteraction) {
        if (
            interaction.customId.startsWith("SUPERUSER_GIVEAWAY_TARGET:") ||
            interaction.customId.startsWith("SUPERUSER_GIVEAWAY_TRIGGER:")
        ) {
            return this.some();
        }
        return this.none();
    }

    public async run(interaction: StringSelectMenuInteraction) {
        if (!interaction.values.length) {
            await interaction.reply({
                content: "Select a value first.",
                ephemeral: true,
            });
            return;
        }

        if (interaction.customId.startsWith("SUPERUSER_GIVEAWAY_TARGET:")) {
            const [, sessionId, pageRaw] = interaction.customId.split(":");
            const session = sessionId
                ? await withOwnedSession(interaction, sessionId)
                : null;
            if (!session) return;
            const next = updateGiveawayPanelSession(session.id, {
                page: Number(pageRaw) || 0,
                targetKey: interaction.values[0],
                triggerKey: undefined,
                dmWinners: undefined,
            });
            if (!next) {
                await interaction.reply({
                    content: "That giveaway builder session expired.",
                    ephemeral: true,
                });
                return;
            }
            await interaction.update(buildGiveawayTriggerPrompt(next));
            return;
        }

        const [, sessionId] = interaction.customId.split(":");
        const session = sessionId
            ? await withOwnedSession(interaction, sessionId)
            : null;
        if (!session) return;
        const next = updateGiveawayPanelSession(session.id, {
            triggerKey: interaction.values[0] as EngagementGiveawayTriggerKey,
            dmWinners: undefined,
        });
        if (!next) {
            await interaction.reply({
                content: "That giveaway builder session expired.",
                ephemeral: true,
            });
            return;
        }
        await interaction.update(buildGiveawayDmPrompt(next));
    }
}

export class SuperuserGiveawayModalHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            name: "superuser-giveaway-modal",
            interactionHandlerType: InteractionHandlerTypes.ModalSubmit,
        });
    }

    public override parse(interaction: ModalSubmitInteraction) {
        if (interaction.customId.startsWith("SUPERUSER_GIVEAWAY_MODAL:")) {
            return this.some();
        }
        return this.none();
    }

    public async run(interaction: ModalSubmitInteraction) {
        const [, sessionId] = interaction.customId.split(":");
        const session = sessionId
            ? await withOwnedSession(interaction, sessionId)
            : null;
        if (!session) return;

        if (!session.source || !session.targetKey || !session.triggerKey) {
            await interaction.reply({
                content: "Finish selecting the source, target, and trigger before configuring the giveaway.",
                ephemeral: true,
            });
            return;
        }

        if (typeof session.dmWinners !== "boolean") {
            await interaction.reply({
                content: "Choose whether winners should receive DMs before submitting the config.",
                ephemeral: true,
            });
            return;
        }

        const title = interaction.fields.getTextInputValue("title").trim();
        const expiresRaw = interaction.fields.getTextInputValue("expires_at").trim();
        const winnersRaw = interaction.fields
            .getTextInputValue("winners_count")
            .trim();
        const winnerMessage = interaction.fields
            .getTextInputValue("winner_message")
            .trim();
        const announceChannelId = interaction.fields
            .getTextInputValue("announce_channel_id")
            .trim();

        if (!title.length) {
            await interaction.reply({
                content: "A giveaway title is required.",
                ephemeral: true,
            });
            return;
        }

        const expiresAt = parseEngagementGiveawayExpiryInput(expiresRaw);
        if (!expiresAt) {
            await interaction.reply({
                content:
                    "Valid until must be a future value like 7d or 2026-03-10 18:00.",
                ephemeral: true,
            });
            return;
        }

        const winnersCount = Number.parseInt(winnersRaw, 10);
        if (!Number.isFinite(winnersCount) || winnersCount < 1) {
            await interaction.reply({
                content: "Amount of winners must be a whole number greater than 0.",
                ephemeral: true,
            });
            return;
        }

        if (!winnerMessage.length) {
            await interaction.reply({
                content: "Message upon winning is required.",
                ephemeral: true,
            });
            return;
        }

        if (announceChannelId && !isValidSnowflake(announceChannelId)) {
            await interaction.reply({
                content: "Announcement channel ID must be a Discord snowflake.",
                ephemeral: true,
            });
            return;
        }

        if (!session.dmWinners && !announceChannelId) {
            await interaction.reply({
                content:
                    "If DMs are disabled, provide an announcement channel ID so winners can still be announced.",
                ephemeral: true,
            });
            return;
        }

        const giveaway = await createEngagementGiveaway({
            title,
            source: session.source,
            targetKey: session.targetKey,
            triggerKey: session.triggerKey,
            expiresAt,
            winnersCount,
            winnerMessage,
            dmWinners: session.dmWinners,
            announceChannelId: announceChannelId || null,
            createdBy: interaction.user.id,
        });

        clearGiveawayPanelSession(session.id);

        await interaction.reply({
            content: [
                `Engagement giveaway created: **${giveaway.title}**`,
                `Source: ${giveaway.source === "BOT" ? "Bot" : "Website"}`,
                `Target: ${giveaway.targetLabel}`,
                `Trigger: ${giveaway.triggerLabel}`,
                `Winners: ${giveaway.winnersCount}`,
                `Ends: ${giveaway.expiresAt}`,
                `DM winners: ${giveaway.dmWinners ? "Yes" : "No"}`,
                `Announcement channel: ${giveaway.announceChannelId ? `<#${giveaway.announceChannelId}>` : "None"}`,
            ].join("\n"),
            ephemeral: true,
        });
    }
}
