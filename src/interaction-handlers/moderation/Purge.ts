import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    ActionRowBuilder,
    MessageFlags,
    ModalBuilder,
    PermissionFlagsBits,
    TextInputBuilder,
    TextInputStyle,
    type ButtonInteraction,
    type ModalSubmitInteraction,
    type StringSelectMenuInteraction,
    type Guild,
    type GuildTextBasedChannel,
} from "discord.js";
import {
    PURGE_CANCEL_PREFIX,
    PURGE_CONFIRM_PREFIX,
    buildPurgeConfirmationContent,
    buildPurgeConfirmationRow,
    buildPurgePanelModalCustomId,
    cancelPendingPurge,
    createPendingPurge,
    executePurgeByMessageIds,
    getPendingPurge,
    parsePositiveIntegerInput,
    parsePurgePanelModalCustomId,
    parsePurgePanelSelectCustomId,
    resolveGuildTextChannelById,
    scanPurgeCandidates,
    takePendingPurge,
    type PurgeMode,
} from "@/services/PurgeService";

const FIELD_COUNT = "purge_count";
const FIELD_USER = "purge_user";
const FIELD_KEYWORD = "purge_keyword";

const hasManageMessagePermission = (interaction: {
    memberPermissions: { has: (permission: bigint) => boolean } | null;
}) =>
    Boolean(
        interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)
    );

const validateBotPurgePermissions = async (
    guild: Guild,
    channel: GuildTextBasedChannel
) => {
    const me = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
    if (!me) {
        return "I couldn't resolve bot permissions in this guild.";
    }

    const channelPermissions = channel.permissionsFor(me);
    const canManageMessages = Boolean(
        channelPermissions?.has(PermissionFlagsBits.ManageMessages)
    );
    const canReadHistory = Boolean(
        channelPermissions?.has(PermissionFlagsBits.ReadMessageHistory)
    );
    if (!canManageMessages || !canReadHistory) {
        return "I need Read Message History and Manage Messages in that channel.";
    }
    return null;
};

const isValidSnowflake = (value: string) => /^\d{15,21}$/.test(value);

export class PurgePanelSelectHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            name: "purge-panel-select",
            interactionHandlerType: InteractionHandlerTypes.SelectMenu,
        });
    }

    public override parse(interaction: StringSelectMenuInteraction) {
        if (!parsePurgePanelSelectCustomId(interaction.customId)) {
            return this.none();
        }
        return this.some();
    }

    public async run(interaction: StringSelectMenuInteraction) {
        try {
            if (!interaction.inGuild()) {
                return interaction.reply({
                    content: "This action can only be used inside a guild.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (!hasManageMessagePermission(interaction)) {
                return interaction.reply({
                    content: "You need Manage Messages permission to use purge.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            const parsed = parsePurgePanelSelectCustomId(interaction.customId);
            if (!parsed) {
                return interaction.reply({
                    content: "Invalid purge panel context.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            const selectedMode = interaction.values[0] as PurgeMode | undefined;
            if (
                selectedMode !== "user" &&
                selectedMode !== "channel" &&
                selectedMode !== "keyword"
            ) {
                return interaction.reply({
                    content: "Invalid purge mode selected.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (selectedMode === "user") {
                const modal = new ModalBuilder()
                    .setCustomId(
                        buildPurgePanelModalCustomId(
                            "user",
                            parsed.channelId,
                            parsed.targetUserId
                        )
                    )
                    .setTitle("Purge User Messages");
                modal.addComponents(
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId(FIELD_COUNT)
                            .setLabel("Number of messages")
                            .setRequired(true)
                            .setStyle(TextInputStyle.Short)
                            .setPlaceholder("100")
                    ),
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId(FIELD_USER)
                            .setLabel("User ID (optional)")
                            .setRequired(false)
                            .setStyle(TextInputStyle.Short)
                            .setValue(parsed.targetUserId)
                    )
                );
                return interaction.showModal(modal);
            }

            if (selectedMode === "channel") {
                const modal = new ModalBuilder()
                    .setCustomId(
                        buildPurgePanelModalCustomId(
                            "channel",
                            parsed.channelId,
                            parsed.targetUserId
                        )
                    )
                    .setTitle("Purge Channel Messages");
                modal.addComponents(
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId(FIELD_COUNT)
                            .setLabel("Number of messages")
                            .setRequired(true)
                            .setStyle(TextInputStyle.Short)
                            .setPlaceholder("100")
                    )
                );
                return interaction.showModal(modal);
            }

            const modal = new ModalBuilder()
                .setCustomId(
                    buildPurgePanelModalCustomId(
                        "keyword",
                        parsed.channelId,
                        parsed.targetUserId
                    )
                )
                .setTitle("Purge Keyword Matches");
            modal.addComponents(
                new ActionRowBuilder<TextInputBuilder>().addComponents(
                    new TextInputBuilder()
                        .setCustomId(FIELD_KEYWORD)
                        .setLabel("Keyword")
                        .setRequired(true)
                        .setStyle(TextInputStyle.Short)
                ),
                new ActionRowBuilder<TextInputBuilder>().addComponents(
                    new TextInputBuilder()
                        .setCustomId(FIELD_COUNT)
                        .setLabel("Max matches (optional)")
                        .setRequired(false)
                        .setStyle(TextInputStyle.Short)
                        .setPlaceholder("Leave empty for all matches")
                )
            );
            return interaction.showModal(modal);
        } catch (error) {
            console.error("Failed to open purge modal:", error);
            if (interaction.deferred || interaction.replied) {
                return interaction.followUp({
                    content: "Failed to open purge panel.",
                    flags: MessageFlags.Ephemeral,
                });
            }
            return interaction.reply({
                content: "Failed to open purge panel.",
                flags: MessageFlags.Ephemeral,
            });
        }
    }
}

export class PurgePanelModalHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            name: "purge-panel-modal",
            interactionHandlerType: InteractionHandlerTypes.ModalSubmit,
        });
    }

    public override parse(interaction: ModalSubmitInteraction) {
        if (!parsePurgePanelModalCustomId(interaction.customId)) {
            return this.none();
        }
        return this.some();
    }

    public async run(interaction: ModalSubmitInteraction) {
        try {
            if (!interaction.inGuild()) {
                return interaction.reply({
                    content: "This action can only be used inside a guild.",
                    flags: MessageFlags.Ephemeral,
                });
            }
            const guild = interaction.guild;
            if (!guild) {
                return interaction.reply({
                    content: "Unable to resolve guild context.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (!hasManageMessagePermission(interaction)) {
                return interaction.reply({
                    content: "You need Manage Messages permission to use purge.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            const parsed = parsePurgePanelModalCustomId(interaction.customId);
            if (!parsed) {
                return interaction.reply({
                    content: "Invalid purge panel payload.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const targetChannel = await resolveGuildTextChannelById(
                guild,
                parsed.channelId
            );
            if (!targetChannel) {
                return interaction.editReply({
                    content: "Unable to access that channel for purge.",
                });
            }

            const permissionError = await validateBotPurgePermissions(
                guild,
                targetChannel
            );
            if (permissionError) {
                return interaction.editReply({ content: permissionError });
            }

            let mode: PurgeMode = parsed.mode;
            let requestedAmount: number | null = null;
            let userId: string | null = null;
            let keyword: string | null = null;

            if (mode === "user") {
                const parsedCount = parsePositiveIntegerInput(
                    interaction.fields.getTextInputValue(FIELD_COUNT)
                );
                if (parsedCount.error || !parsedCount.value) {
                    return interaction.editReply({
                        content: parsedCount.error ?? "Invalid number provided.",
                    });
                }
                requestedAmount = parsedCount.value;

                const inputUserId = interaction.fields
                    .getTextInputValue(FIELD_USER)
                    .trim();
                userId = inputUserId.length ? inputUserId : parsed.targetUserId;
                if (!userId || !isValidSnowflake(userId)) {
                    return interaction.editReply({
                        content: "Provide a valid Discord user ID.",
                    });
                }
            }

            if (mode === "channel") {
                const parsedCount = parsePositiveIntegerInput(
                    interaction.fields.getTextInputValue(FIELD_COUNT)
                );
                if (parsedCount.error || !parsedCount.value) {
                    return interaction.editReply({
                        content: parsedCount.error ?? "Invalid number provided.",
                    });
                }
                requestedAmount = parsedCount.value;
            }

            if (mode === "keyword") {
                keyword = interaction.fields.getTextInputValue(FIELD_KEYWORD).trim();
                if (!keyword.length) {
                    return interaction.editReply({
                        content: "Provide a keyword for keyword purge.",
                    });
                }

                const parsedCount = parsePositiveIntegerInput(
                    interaction.fields.getTextInputValue(FIELD_COUNT),
                    { optional: true }
                );
                if (parsedCount.error) {
                    return interaction.editReply({
                        content: parsedCount.error,
                    });
                }
                requestedAmount = parsedCount.value;
            }

            const scanResult = await scanPurgeCandidates({
                channel: targetChannel,
                mode,
                requestedAmount,
                userId,
                keyword,
            });

            if (!scanResult.foundCount) {
                return interaction.editReply({
                    content: "No matching messages were found for this purge query.",
                });
            }

            const pending = createPendingPurge({
                requestedBy: interaction.user.id,
                guildId: interaction.guildId,
                channelId: targetChannel.id,
                mode,
                userId,
                keyword,
                requestedAmount,
                messageIds: scanResult.messageIds,
            });

            return interaction.editReply({
                content: buildPurgeConfirmationContent(pending),
                components: [buildPurgeConfirmationRow(pending.token)],
            });
        } catch (error) {
            console.error("Failed to build purge confirmation:", error);
            if (interaction.deferred || interaction.replied) {
                return interaction.editReply({
                    content:
                        "An error occurred while preparing this purge request.",
                    components: [],
                });
            }
            return interaction.reply({
                content: "An error occurred while preparing this purge request.",
                flags: MessageFlags.Ephemeral,
            });
        }
    }
}

export class PurgeConfirmButtonHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            name: "purge-confirm-button",
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    public override parse(interaction: ButtonInteraction) {
        if (
            !interaction.customId.startsWith(PURGE_CONFIRM_PREFIX) &&
            !interaction.customId.startsWith(PURGE_CANCEL_PREFIX)
        ) {
            return this.none();
        }
        return this.some();
    }

    public async run(interaction: ButtonInteraction) {
        try {
            const isConfirm = interaction.customId.startsWith(PURGE_CONFIRM_PREFIX);
            const prefix = isConfirm ? PURGE_CONFIRM_PREFIX : PURGE_CANCEL_PREFIX;
            const token = interaction.customId.slice(prefix.length);
            if (!token) {
                return interaction.reply({
                    content: "Invalid purge confirmation token.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            const pending = getPendingPurge(token);
            if (!pending) {
                return interaction.update({
                    content: "This purge confirmation expired.",
                    components: [],
                });
            }

            if (pending.requestedBy !== interaction.user.id) {
                return interaction.reply({
                    content: "Only the requester can confirm or cancel this purge.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (!isConfirm) {
                cancelPendingPurge(token);
                return interaction.update({
                    content: "Purge canceled.",
                    components: [],
                });
            }

            const active = takePendingPurge(token);
            if (!active) {
                return interaction.update({
                    content: "This purge confirmation expired.",
                    components: [],
                });
            }

            // Acknowledge immediately to avoid interaction timeout while deleting.
            await interaction.update({
                content: `Purge started. Processing **${active.foundCount}** message${
                    active.foundCount === 1 ? "" : "s"
                }...`,
                components: [],
            });

            if (!interaction.inGuild()) {
                return interaction.followUp({
                    content: "This action can only be used inside a guild.",
                    flags: MessageFlags.Ephemeral,
                });
            }
            const guild = interaction.guild;
            if (!guild) {
                return interaction.followUp({
                    content: "Unable to resolve guild context.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (active.guildId !== interaction.guildId) {
                return interaction.followUp({
                    content: "This purge token is no longer valid in this guild.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            const targetChannel = await resolveGuildTextChannelById(
                guild,
                active.channelId
            );
            if (!targetChannel) {
                return interaction.followUp({
                    content: "Unable to access the target channel for purge.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            const permissionError = await validateBotPurgePermissions(
                guild,
                targetChannel
            );
            if (permissionError) {
                return interaction.followUp({
                    content: permissionError,
                    flags: MessageFlags.Ephemeral,
                });
            }

            const result = await executePurgeByMessageIds(
                targetChannel,
                active.messageIds
            );

            return interaction.followUp({
                content: [
                    `Purge complete.`,
                    `Found: **${active.foundCount}**`,
                    `Deleted: **${result.deleted}**`,
                    `Failed: **${result.failed}**`,
                ].join("\n"),
                flags: MessageFlags.Ephemeral,
            });
        } catch (error) {
            console.error("Failed to execute purge:", error);
            if (interaction.deferred || interaction.replied) {
                return interaction.followUp({
                    content: "An error occurred while purging messages.",
                    flags: MessageFlags.Ephemeral,
                });
            }
            return interaction.reply({
                content: "An error occurred while purging messages.",
                flags: MessageFlags.Ephemeral,
            });
        }
    }
}
