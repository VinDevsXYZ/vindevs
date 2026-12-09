import Configuration from "@/Configuration";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    addLogBlacklistChannel,
    getStaffServer,
    registerStaffServer,
    removeLogBlacklistChannel,
    setDepartmentServer,
    STAFF_LOG_CATEGORY_DEFINITIONS,
} from "@/services/StaffServerService";
import {
    STAFF_DEPARTMENT_DEFINITIONS,
    type StaffDepartmentKey,
} from "@/services/StaffService/definitions";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";

import { Subcommand } from "@sapphire/plugin-subcommands";
import { ChatInputCommandInteraction, type Client } from "discord.js";

const SNOWFLAKE_PATTERN = /^\d{17,20}$/;
const CHANNEL_MENTION_PATTERN = /^<#(\d{17,20})>$/;

// Accept a bare snowflake or a #mention; channels being blacklisted usually
// live in a monitored guild, not the guild the command is invoked from, so a
// free-text ID (rather than a channel picker) is what actually works.
const extractChannelId = (raw: string): string | null => {
    const trimmed = raw.trim();
    const mention = CHANNEL_MENTION_PATTERN.exec(trimmed);
    if (mention) return mention[1]!;
    return SNOWFLAKE_PATTERN.test(trimmed) ? trimmed : null;
};

const describeChannel = (client: Client, id: string): string => {
    const channel = client.channels.cache.get(id);
    if (channel && "name" in channel && typeof channel.name === "string") {
        const guildName =
            "guild" in channel && channel.guild ? channel.guild.name : null;
        return guildName
            ? `#${channel.name}, ${guildName} (\`${id}\`)`
            : `#${channel.name} (\`${id}\`)`;
    }
    return `\`${id}\``;
};

export default class StaffServerCommand extends Subcommand {
    public constructor(
        context: Subcommand.LoaderContext,
        options: Subcommand.Options,
    ) {
        super(context, {
            ...options,
            name: "staffserver",
            subcommands: [
                { name: "register", chatInputRun: "registerCmd" },
                { name: "department", chatInputRun: "departmentCmd" },
                {
                    name: "blacklist",
                    type: "group",
                    entries: [
                        { name: "add", chatInputRun: "blacklistAddCmd" },
                        { name: "remove", chatInputRun: "blacklistRemoveCmd" },
                        { name: "list", chatInputRun: "blacklistListCmd" },
                    ],
                },
            ],
        });
    }

    public override async registerApplicationCommands(
        registry: Subcommand.Registry,
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                builder
                    .setName("staffserver")
                    .setDescription("VinDevs staff server registry.")
                    .addSubcommand((sub) =>
                        sub
                            .setName("register")
                            .setDescription(
                                "Register a server as the VinDevs staff server and provision log channels.",
                            )
                            .addStringOption((opt) =>
                                opt
                                    .setName("server_id")
                                    .setDescription(
                                        "Discord server ID (the bot must already be a member).",
                                    )
                                    .setRequired(true),
                            ),
                    )
                    .addSubcommand((sub) =>
                        sub
                            .setName("department")
                            .setDescription(
                                "Map a staff department to its own Discord server (or clear the mapping).",
                            )
                            .addStringOption((opt) =>
                                opt
                                    .setName("department")
                                    .setDescription("Staff department.")
                                    .setRequired(true)
                                    .addChoices(
                                        ...STAFF_DEPARTMENT_DEFINITIONS.map(
                                            (definition) => ({
                                                name: definition.label,
                                                value: definition.key,
                                            }),
                                        ),
                                    ),
                            )
                            .addStringOption((opt) =>
                                opt
                                    .setName("server_id")
                                    .setDescription(
                                        "Discord server ID (the bot must be a member), or 'clear' to remove the mapping.",
                                    )
                                    .setRequired(true),
                            ),
                    )
                    .addSubcommandGroup((group) =>
                        group
                            .setName("blacklist")
                            .setDescription(
                                "Channels excluded from message delete/edit logging.",
                            )
                            .addSubcommand((sub) =>
                                sub
                                    .setName("add")
                                    .setDescription(
                                        "Stop mirroring deletes/edits from a channel or category to the staff logs.",
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("channel")
                                            .setDescription(
                                                "Channel or category ID (or #mention). Works across any monitored server.",
                                            )
                                            .setRequired(true),
                                    ),
                            )
                            .addSubcommand((sub) =>
                                sub
                                    .setName("remove")
                                    .setDescription(
                                        "Resume logging deletes/edits from a channel or category.",
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("channel")
                                            .setDescription(
                                                "Channel or category ID (or #mention) to un-blacklist.",
                                            )
                                            .setRequired(true),
                                    ),
                            )
                            .addSubcommand((sub) =>
                                sub
                                    .setName("list")
                                    .setDescription(
                                        "List channels currently excluded from message logging.",
                                    ),
                            ),
                    ),
            {
                includeWebsiteGuilds: true,
                additionalGuildIds: [Configuration.discordApp.servers.main],
            },
        );
    }

    // ── register ─────────────────────────────────────────────────────────────
    public async registerCmd(interaction: ChatInputCommandInteraction) {
        if (!(await ensureEphemeralReply(interaction))) return;

        if (!canManageVinDevsStaff(interaction.user.id)) {
            return respondToInteraction(interaction, {
                content:
                    "Only VinDevs superusers can register the staff server.",
            });
        }

        const serverId = interaction.options
            .getString("server_id", true)
            .trim();
        if (!SNOWFLAKE_PATTERN.test(serverId)) {
            return respondToInteraction(interaction, {
                content:
                    "That doesn't look like a Discord server ID. Paste the numeric server ID (17-20 digits).",
            });
        }

        try {
            const { record, warnings } = await registerStaffServer(
                serverId,
                interaction.user.id,
            );
            const guildName =
                interaction.client.guilds.cache.get(record.guildId)?.name ??
                record.guildId;

            const channelLines = STAFF_LOG_CATEGORY_DEFINITIONS.map(
                (definition) => {
                    const channelId = record.channels[definition.key];
                    return `• **${definition.label}**, ${
                        channelId ? `<#${channelId}>` : "*not mapped*"
                    }`;
                },
            );

            const lines = [
                `✅ **${guildName}** is now the VinDevs staff server.`,
                "",
                "**Log channels**",
                ...channelLines,
            ];
            if (warnings.length) {
                lines.push(
                    "",
                    "**Warnings**",
                    ...warnings.map((warning) => `• ${warning}`),
                );
            }
            lines.push(
                "",
                `Adjust channel mappings any time at ${Configuration.webApp.baseUrl}/staff/server.`,
                "Map per-department servers with `/staffserver department`.",
            );

            return respondToInteraction(interaction, {
                content: lines.join("\n").slice(0, 2000),
            });
        } catch (error) {
            return respondToInteraction(interaction, {
                content:
                    error instanceof Error
                        ? error.message
                        : "Failed to register the staff server.",
            });
        }
    }

    // ── department ───────────────────────────────────────────────────────────
    public async departmentCmd(interaction: ChatInputCommandInteraction) {
        if (!(await ensureEphemeralReply(interaction))) return;

        if (!canManageVinDevsStaff(interaction.user.id)) {
            return respondToInteraction(interaction, {
                content:
                    "Only VinDevs superusers can manage department servers.",
            });
        }

        const department = interaction.options.getString(
            "department",
            true,
        ) as StaffDepartmentKey;
        const departmentLabel =
            STAFF_DEPARTMENT_DEFINITIONS.find(
                (definition) => definition.key === department,
            )?.label ?? department;

        const serverId = interaction.options
            .getString("server_id", true)
            .trim();
        const clearing = serverId.toLowerCase() === "clear";
        if (!clearing && !SNOWFLAKE_PATTERN.test(serverId)) {
            return respondToInteraction(interaction, {
                content:
                    "That doesn't look like a Discord server ID. Paste the numeric server ID (17-20 digits), or `clear` to remove the mapping.",
            });
        }

        try {
            const record = await setDepartmentServer(
                department,
                clearing ? null : serverId,
                interaction.user.id,
            );
            if (clearing) {
                return respondToInteraction(interaction, {
                    content: `✅ Cleared the **${departmentLabel}** department server. New enrollees will only be invited to the staff server.`,
                });
            }

            const mappedGuildId =
                record.departmentServers[department]?.guildId ?? serverId;
            const guildName =
                interaction.client.guilds.cache.get(mappedGuildId)?.name ??
                mappedGuildId;
            return respondToInteraction(interaction, {
                content: [
                    `✅ **${departmentLabel}** now uses **${guildName}** (\`${mappedGuildId}\`) as its department server.`,
                    "New enrollees will be DM'd a single-use invite button alongside the staff server invite.",
                ].join("\n"),
            });
        } catch (error) {
            return respondToInteraction(interaction, {
                content:
                    error instanceof Error
                        ? error.message
                        : "Failed to update the department server.",
            });
        }
    }

    // ── blacklist ────────────────────────────────────────────────────────────
    public async blacklistAddCmd(interaction: ChatInputCommandInteraction) {
        if (!(await ensureEphemeralReply(interaction))) return;

        if (!canManageVinDevsStaff(interaction.user.id)) {
            return respondToInteraction(interaction, {
                content:
                    "Only VinDevs superusers can manage the log blacklist.",
            });
        }

        const channelId = extractChannelId(
            interaction.options.getString("channel", true),
        );
        if (!channelId) {
            return respondToInteraction(interaction, {
                content:
                    "That doesn't look like a channel. Provide a channel or category ID (17-20 digits) or a #mention.",
            });
        }

        try {
            const { record, changed } = await addLogBlacklistChannel(
                channelId,
                interaction.user.id,
            );
            const label = describeChannel(interaction.client, channelId);
            return respondToInteraction(interaction, {
                content: (changed
                    ? [
                          `✅ ${label} is now excluded from message logging.`,
                          "Deletes and edits here, and in any channel or thread under it if it's a category, will no longer be mirrored to the staff logs.",
                      ]
                    : [`${label} was already blacklisted.`]
                )
                    .concat(
                        `${record.logBlacklist.length} channel(s) blacklisted.`,
                    )
                    .join("\n"),
            });
        } catch (error) {
            return respondToInteraction(interaction, {
                content:
                    error instanceof Error
                        ? error.message
                        : "Failed to update the log blacklist.",
            });
        }
    }

    public async blacklistRemoveCmd(interaction: ChatInputCommandInteraction) {
        if (!(await ensureEphemeralReply(interaction))) return;

        if (!canManageVinDevsStaff(interaction.user.id)) {
            return respondToInteraction(interaction, {
                content:
                    "Only VinDevs superusers can manage the log blacklist.",
            });
        }

        const channelId = extractChannelId(
            interaction.options.getString("channel", true),
        );
        if (!channelId) {
            return respondToInteraction(interaction, {
                content:
                    "That doesn't look like a channel. Provide a channel or category ID (17-20 digits) or a #mention.",
            });
        }

        try {
            const { record, changed } = await removeLogBlacklistChannel(
                channelId,
                interaction.user.id,
            );
            const label = describeChannel(interaction.client, channelId);
            return respondToInteraction(interaction, {
                content: (changed
                    ? `✅ ${label} is no longer blacklisted; message logging resumes there.`
                    : `${label} was not on the blacklist.`
                ).concat(
                    `\n${record.logBlacklist.length} channel(s) blacklisted.`,
                ),
            });
        } catch (error) {
            return respondToInteraction(interaction, {
                content:
                    error instanceof Error
                        ? error.message
                        : "Failed to update the log blacklist.",
            });
        }
    }

    public async blacklistListCmd(interaction: ChatInputCommandInteraction) {
        if (!(await ensureEphemeralReply(interaction))) return;

        if (!canManageVinDevsStaff(interaction.user.id)) {
            return respondToInteraction(interaction, {
                content: "Only VinDevs superusers can view the log blacklist.",
            });
        }

        const record = await getStaffServer();
        if (!record) {
            return respondToInteraction(interaction, {
                content:
                    "No staff server is registered yet. Run `/staffserver register` first.",
            });
        }
        if (!record.logBlacklist.length) {
            return respondToInteraction(interaction, {
                content:
                    "No channels are blacklisted, message deletes and edits are logged from every monitored channel.",
            });
        }

        const lines = record.logBlacklist.map(
            (id) => `• ${describeChannel(interaction.client, id)}`,
        );
        return respondToInteraction(interaction, {
            content: [
                "**Message-log blacklist**",
                ...lines,
                "",
                "Deletes and edits from these channels (and any channel or thread under a blacklisted category) are never mirrored to the staff logs.",
            ]
                .join("\n")
                .slice(0, 2000),
        });
    }
}
