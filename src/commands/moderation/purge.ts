import Configuration from "@/Configuration";
import {
    buildPurgeConfirmationContent,
    buildPurgeConfirmationRow,
    createPendingPurge,
    scanPurgeCandidates,
    type PurgeMode,
} from "@/services/PurgeService";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import { Subcommand } from "@sapphire/plugin-subcommands";
import {
    ChannelType,
    PermissionFlagsBits,
    type ChatInputCommandInteraction,
    type GuildTextBasedChannel,
} from "discord.js";

const asGuildTextChannel = (
    channel: unknown
): GuildTextBasedChannel | null => {
    if (!channel || typeof channel !== "object") return null;
    if (!("isTextBased" in channel) || typeof channel.isTextBased !== "function") {
        return null;
    }
    if (!channel.isTextBased()) return null;
    if ("isDMBased" in channel && typeof channel.isDMBased === "function") {
        if (channel.isDMBased()) return null;
    }
    if (!("messages" in channel)) return null;
    return channel as GuildTextBasedChannel;
};

type PurgePreviewOptions = {
    mode: PurgeMode;
    requestedAmount?: number | null;
    userId?: string | null;
    keyword?: string | null;
};

export default class extends Subcommand {
    public constructor(
        context: Subcommand.LoaderContext,
        options: Subcommand.Options
    ) {
        super(context, {
            ...options,
            name: "purge",
            subcommands: [
                {
                    name: "user",
                    chatInputRun: "chatInputUser",
                },
                {
                    name: "channel",
                    chatInputRun: "chatInputChannel",
                },
                {
                    name: "messages_with_keyword",
                    chatInputRun: "chatInputKeyword",
                },
            ],
        });
    }

    public override async registerApplicationCommands(
        registry: Subcommand.Registry
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                builder
                    .setName("purge")
                    .setDescription(
                        "Purge messages by user, channel, or keyword."
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("user")
                            .setDescription("Purge a user's messages.")
                            .addUserOption((option) =>
                                option
                                    .setName("user")
                                    .setDescription("User to purge messages from.")
                                    .setRequired(true)
                            )
                            .addIntegerOption((option) =>
                                option
                                    .setName("number")
                                    .setDescription("How many matching messages to purge.")
                                    .setRequired(true)
                                    .setMinValue(1)
                            )
                            .addChannelOption((option) =>
                                option
                                    .setName("channel")
                                    .setDescription(
                                        "Channel to purge in (defaults to current channel)."
                                    )
                                    .addChannelTypes(
                                        ChannelType.GuildText,
                                        ChannelType.GuildAnnouncement
                                    )
                                    .setRequired(false)
                            )
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("channel")
                            .setDescription("Purge recent messages in a channel.")
                            .addIntegerOption((option) =>
                                option
                                    .setName("number")
                                    .setDescription("How many recent messages to purge.")
                                    .setRequired(true)
                                    .setMinValue(1)
                            )
                            .addChannelOption((option) =>
                                option
                                    .setName("channel")
                                    .setDescription(
                                        "Channel to purge in (defaults to current channel)."
                                    )
                                    .addChannelTypes(
                                        ChannelType.GuildText,
                                        ChannelType.GuildAnnouncement
                                    )
                                    .setRequired(false)
                            )
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("messages_with_keyword")
                            .setDescription(
                                "Purge messages containing a keyword."
                            )
                            .addStringOption((option) =>
                                option
                                    .setName("keyword")
                                    .setDescription("Keyword to match in message content.")
                                    .setRequired(true)
                            )
                            .addChannelOption((option) =>
                                option
                                    .setName("channel")
                                    .setDescription(
                                        "Channel to purge in (defaults to current channel)."
                                    )
                                    .addChannelTypes(
                                        ChannelType.GuildText,
                                        ChannelType.GuildAnnouncement
                                    )
                                    .setRequired(false)
                            )
                            .addIntegerOption((option) =>
                                option
                                    .setName("number")
                                    .setDescription(
                                        "Optional max number of matches to purge (leave empty for all)."
                                    )
                                    .setRequired(false)
                                    .setMinValue(1)
                            )
                    )
                    .setDefaultMemberPermissions(
                        PermissionFlagsBits.ManageMessages
                    ),
            {
                includeWebsiteGuilds: true,
                additionalGuildIds: [Configuration.discordApp.servers.main],
            }
        );
    }

    private async getTargetChannel(
        interaction: ChatInputCommandInteraction
    ): Promise<GuildTextBasedChannel | null> {
        const selected = interaction.options.getChannel("channel", false);
        if (selected) {
            return asGuildTextChannel(selected);
        }
        return asGuildTextChannel(interaction.channel);
    }

    private async runPreview(
        interaction: ChatInputCommandInteraction,
        options: PurgePreviewOptions
    ) {
        try {
            if (!interaction.guild || !interaction.guildId) {
                return respondToInteraction(interaction, {
                    content: "This command can only be used in a guild.",
                });
            }

            if (
                !interaction.memberPermissions?.has(
                    PermissionFlagsBits.ManageMessages
                )
            ) {
                return respondToInteraction(interaction, {
                    content: "You need Manage Messages permission to use purge.",
                });
            }

            const targetChannel = await this.getTargetChannel(interaction);
            if (!targetChannel) {
                return respondToInteraction(interaction, {
                    content: "Select a valid text channel.",
                });
            }

            const me =
                interaction.guild.members.me ??
                (await interaction.guild.members.fetchMe().catch(() => null));
            if (!me) {
                return respondToInteraction(interaction, {
                    content: "I couldn't resolve bot permissions in this guild.",
                });
            }

            const channelPermissions = targetChannel.permissionsFor(me);
            const canReadHistory = Boolean(
                channelPermissions?.has(PermissionFlagsBits.ReadMessageHistory)
            );
            const canManageMessages = Boolean(
                channelPermissions?.has(PermissionFlagsBits.ManageMessages)
            );
            if (!canReadHistory || !canManageMessages) {
                return respondToInteraction(interaction, {
                    content:
                        "I need Read Message History and Manage Messages in that channel.",
                });
            }

            const scanResult = await scanPurgeCandidates({
                channel: targetChannel,
                mode: options.mode,
                requestedAmount: options.requestedAmount ?? null,
                userId: options.userId ?? null,
                keyword: options.keyword ?? null,
            });

            if (!scanResult.foundCount) {
                return respondToInteraction(interaction, {
                    content: "No matching messages were found for this purge query.",
                });
            }

            const pending = createPendingPurge({
                requestedBy: interaction.user.id,
                guildId: interaction.guildId,
                channelId: targetChannel.id,
                mode: options.mode,
                userId: options.userId ?? null,
                keyword: options.keyword ?? null,
                requestedAmount: options.requestedAmount ?? null,
                messageIds: scanResult.messageIds,
            });

            return respondToInteraction(interaction, {
                content: buildPurgeConfirmationContent(pending),
                components: [buildPurgeConfirmationRow(pending.token)],
            });
        } catch (error) {
            console.error("Failed to build purge preview:", error);
            return respondToInteraction(interaction, {
                content:
                    "An error occurred while preparing the purge. Please try again.",
            });
        }
    }

    public async chatInputUser(interaction: ChatInputCommandInteraction) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        const selectedUser = interaction.options.getUser("user", true);
        const selectedAmount = interaction.options.getInteger("number", true);
        return this.runPreview(interaction, {
            mode: "user",
            requestedAmount: selectedAmount,
            userId: selectedUser.id,
        });
    }

    public async chatInputChannel(interaction: ChatInputCommandInteraction) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        const selectedAmount = interaction.options.getInteger("number", true);
        return this.runPreview(interaction, {
            mode: "channel",
            requestedAmount: selectedAmount,
        });
    }

    public async chatInputKeyword(interaction: ChatInputCommandInteraction) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        const keyword = interaction.options.getString("keyword", true).trim();
        const selectedAmount = interaction.options.getInteger("number", false);
        return this.runPreview(interaction, {
            mode: "keyword",
            keyword,
            requestedAmount: selectedAmount ?? null,
        });
    }
}
