import { Subcommand } from "@sapphire/plugin-subcommands";
import {
    ChannelType,
    PermissionFlagsBits,
    type Collection,
    type Message,
} from "discord.js";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { extractHistoricalVerificationRecord } from "@/services/VerificationLogService";
import { linkRobloxAccountDirect } from "@/services/ProfileService/Link/modules/LinkRobloxDirect";
import { parseDynoModlog } from "@/services/InfractionService/Infractions/modules/ParseDynoModlog";
import { importDynoInfraction } from "@/services/InfractionService/Infractions/modules/ImportDynoInfraction";
import { importTicketToolTranscript } from "@/services/TicketTranscriptService";

const FETCH_BATCH = 100;
const DEFAULT_SCAN_LIMIT = 10000;
const MAX_SCAN_LIMIT = 100000;
const PROGRESS_EVERY = 500;

type ScanHandler = (
    message: Message,
    scannedSoFar: number
) => Promise<void> | void;

type TextChannelLike = {
    messages: {
        fetch: (input?: Record<string, unknown>) => Promise<
            Collection<string, Message>
        >;
    };
    isTextBased?: () => boolean;
};

const asHistoryChannel = (channel: unknown): TextChannelLike | null => {
    if (!channel || typeof channel !== "object") return null;
    const candidate = channel as {
        isTextBased?: () => boolean;
        messages?: { fetch?: unknown };
    };
    if (typeof candidate.isTextBased === "function" && !candidate.isTextBased()) {
        return null;
    }
    if (typeof candidate.messages?.fetch !== "function") return null;
    return channel as TextChannelLike;
};

/** Paginates a channel's history oldest-cursor style, invoking `handler`. */
const scanChannelHistory = async (
    channel: TextChannelLike,
    limit: number,
    handler: ScanHandler
): Promise<number> => {
    let before: string | undefined;
    let scanned = 0;

    while (scanned < limit) {
        const batch = await channel.messages.fetch({
            limit: FETCH_BATCH,
            ...(before ? { before } : {}),
        });
        if (!batch.size) break;

        for (const message of batch.values()) {
            scanned += 1;
            await handler(message, scanned);
            if (scanned >= limit) break;
        }

        const nextCursor = batch.last()?.id;
        if (!nextCursor || nextCursor === before) break;
        before = nextCursor;
    }

    return scanned;
};

export default class extends Subcommand {
    public constructor(
        context: Subcommand.LoaderContext,
        options: Subcommand.Options
    ) {
        super(context, {
            ...options,
            name: "scrape",
            subcommands: [
                { name: "rover", chatInputRun: "chatInputRover" },
                { name: "modlogs", chatInputRun: "chatInputModlogs" },
                { name: "tickets", chatInputRun: "chatInputTickets" },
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
                    .setName("scrape")
                    .setDescription(
                        "Backfill VinDevs data from external bot logs."
                    )
                    .setDMPermission(false)
                    .setDefaultMemberPermissions(
                        PermissionFlagsBits.Administrator
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("rover")
                            .setDescription(
                                "Import Roblox links from a RoVer verification log channel."
                            )
                            .addChannelOption((option) =>
                                option
                                    .setName("channel")
                                    .setDescription(
                                        "The RoVer log channel to read."
                                    )
                                    .addChannelTypes(
                                        ChannelType.GuildText,
                                        ChannelType.GuildAnnouncement
                                    )
                                    .setRequired(true)
                            )
                            .addIntegerOption((option) =>
                                option
                                    .setName("limit")
                                    .setDescription(
                                        "Max messages to scan (default 10000)."
                                    )
                                    .setMinValue(1)
                            )
                            .addBooleanOption((option) =>
                                option
                                    .setName("broadcast")
                                    .setDescription(
                                        "Post a verification log card per link (default: off)."
                                    )
                            )
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("modlogs")
                            .setDescription(
                                "Import infractions from a Dyno mod-log channel."
                            )
                            .addChannelOption((option) =>
                                option
                                    .setName("channel")
                                    .setDescription(
                                        "The Dyno mod-log channel to read."
                                    )
                                    .addChannelTypes(
                                        ChannelType.GuildText,
                                        ChannelType.GuildAnnouncement
                                    )
                                    .setRequired(true)
                            )
                            .addIntegerOption((option) =>
                                option
                                    .setName("limit")
                                    .setDescription(
                                        "Max messages to scan (default 10000)."
                                    )
                                    .setMinValue(1)
                            )
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("tickets")
                            .setDescription(
                                "Import TicketTool transcripts from a transcript log channel."
                            )
                            .addChannelOption((option) =>
                                option
                                    .setName("channel")
                                    .setDescription(
                                        "The channel where TicketTool posts transcripts."
                                    )
                                    .addChannelTypes(
                                        ChannelType.GuildText,
                                        ChannelType.GuildAnnouncement
                                    )
                                    .setRequired(true)
                            )
                            .addIntegerOption((option) =>
                                option
                                    .setName("limit")
                                    .setDescription(
                                        "Max messages to scan (default 10000)."
                                    )
                                    .setMinValue(1)
                            )
                            .addBooleanOption((option) =>
                                option
                                    .setName("replace")
                                    .setDescription(
                                        "Rebuild tickets that were already imported."
                                    )
                            )
                    ),
            { includeWebsiteGuilds: true }
        );
    }

    private async guard(
        interaction: Subcommand.ChatInputCommandInteraction
    ): Promise<TextChannelLike | null> {
        if (!canManageVinDevsStaff(interaction.user.id)) {
            await respondToInteraction(interaction, {
                content: "Only superusers can run scrapers.",
            });
            return null;
        }
        const channelOption = interaction.options.getChannel("channel", true);
        const resolved =
            interaction.guild?.channels.cache.get(channelOption.id) ??
            (await interaction.guild?.channels
                .fetch(channelOption.id)
                .catch(() => null)) ??
            channelOption;
        const channel = asHistoryChannel(resolved);
        if (!channel) {
            await respondToInteraction(interaction, {
                content: "That channel has no readable message history.",
            });
            return null;
        }
        return channel;
    }

    private resolveLimit(
        interaction: Subcommand.ChatInputCommandInteraction
    ): number {
        const requested =
            interaction.options.getInteger("limit") ?? DEFAULT_SCAN_LIMIT;
        return Math.min(Math.max(requested, 1), MAX_SCAN_LIMIT);
    }

    public async chatInputRover(
        interaction: Subcommand.ChatInputCommandInteraction
    ) {
        if (!(await ensureEphemeralReply(interaction))) return;
        const channel = await this.guard(interaction);
        if (!channel) return;

        const limit = this.resolveLimit(interaction);
        const broadcast = interaction.options.getBoolean("broadcast") ?? false;

        const stats = {
            linked: 0,
            updated: 0,
            alreadyLinked: 0,
            invalid: 0,
            failed: 0,
            noRecord: 0,
        };

        const totalScanned = await scanChannelHistory(channel, limit, async (message, count) => {
            if (count % PROGRESS_EVERY === 0) {
                await respondToInteraction(interaction, {
                    content: `Scanning RoVer logs… ${count} messages read, ${stats.linked + stats.updated} links applied.`,
                });
            }
            const record = extractHistoricalVerificationRecord(message);
            if (!record?.robloxId) {
                stats.noRecord += 1;
                return;
            }
            const result = await linkRobloxAccountDirect(
                record.discordId,
                record.robloxId,
                {
                    robloxUsername: record.robloxUsername ?? null,
                    robloxDisplayName: record.robloxDisplayName ?? null,
                    source: "RoVer import",
                    broadcast,
                    syncRoles: true,
                }
            );
            switch (result.status) {
                case "linked":
                    stats.linked += 1;
                    break;
                case "updated":
                    stats.updated += 1;
                    break;
                case "already-linked":
                    stats.alreadyLinked += 1;
                    break;
                case "invalid":
                    stats.invalid += 1;
                    break;
                default:
                    stats.failed += 1;
            }
        }).catch((error) => {
            console.error("RoVer scrape failed:", error);
            return -1;
        });

        await respondToInteraction(interaction, {
            content: [
                `**RoVer import complete**, scanned ${totalScanned < 0 ? "?" : totalScanned} messages.`,
                `• Newly linked: **${stats.linked}**`,
                `• Updated links: **${stats.updated}**`,
                `• Already linked: **${stats.alreadyLinked}**`,
                `• No verified record: ${stats.noRecord}`,
                stats.invalid || stats.failed
                    ? `• Invalid/failed: ${stats.invalid}/${stats.failed}`
                    : null,
                `Roles were refreshed across all registered servers for each link.`,
            ]
                .filter(Boolean)
                .join("\n"),
        });
    }

    public async chatInputModlogs(
        interaction: Subcommand.ChatInputCommandInteraction
    ) {
        if (!(await ensureEphemeralReply(interaction))) return;
        const channel = await this.guard(interaction);
        if (!channel) return;
        if (!interaction.guildId) {
            await respondToInteraction(interaction, {
                content: "Run this in the guild whose infractions you're importing.",
            });
            return;
        }

        const limit = this.resolveLimit(interaction);
        const guildId = interaction.guildId;

        const stats = {
            created: 0,
            duplicate: 0,
            skipped: 0,
            failed: 0,
        };
        const byType: Record<string, number> = {};

        const totalScanned = await scanChannelHistory(channel, limit, async (message, count) => {
            if (count % PROGRESS_EVERY === 0) {
                await respondToInteraction(interaction, {
                    content: `Scanning mod logs… ${count} messages read, ${stats.created} infractions imported.`,
                });
            }
            const parsed = parseDynoModlog(message);
            if (!parsed) return;
            const result = await importDynoInfraction(parsed, {
                guildId,
                sourceMessageId: message.id,
            });
            if (result.status === "created" && result.infractionType) {
                byType[result.infractionType] =
                    (byType[result.infractionType] ?? 0) + 1;
            }
            stats[result.status] += 1;
        }).catch((error) => {
            console.error("Modlog scrape failed:", error);
            return -1;
        });

        const typeBreakdown = Object.entries(byType)
            .map(([type, count]) => `${type}: ${count}`)
            .join(", ");

        await respondToInteraction(interaction, {
            content: [
                `**Mod-log import complete**, scanned ${totalScanned < 0 ? "?" : totalScanned} messages.`,
                `• Imported: **${stats.created}**${typeBreakdown ? ` (${typeBreakdown})` : ""}`,
                `• Already imported: ${stats.duplicate}`,
                `• Skipped (reversals/unsupported): ${stats.skipped}`,
                stats.failed ? `• Failed: ${stats.failed}` : null,
            ]
                .filter(Boolean)
                .join("\n"),
        });
    }

    public async chatInputTickets(
        interaction: Subcommand.ChatInputCommandInteraction
    ) {
        if (!(await ensureEphemeralReply(interaction))) return;
        const channel = await this.guard(interaction);
        if (!channel) return;

        const limit = this.resolveLimit(interaction);
        const replace = interaction.options.getBoolean("replace") ?? false;

        const stats = {
            created: 0,
            updated: 0,
            duplicate: 0,
            invalid: 0,
            failed: 0,
        };

        const totalScanned = await scanChannelHistory(channel, limit, async (message, count) => {
            if (count % PROGRESS_EVERY === 0) {
                await respondToInteraction(interaction, {
                    content: `Scanning transcripts… ${count} messages read, ${stats.created + stats.updated} imported.`,
                });
            }

            const transcripts: string[] = [];

            // TicketTool posts transcripts as .html/.txt attachments.
            for (const attachment of message.attachments.values()) {
                const name = (attachment.name ?? "").toLowerCase();
                if (name.endsWith(".html") || name.endsWith(".txt")) {
                    try {
                        const response = await fetch(attachment.url);
                        if (response.ok) transcripts.push(await response.text());
                    } catch (error) {
                        console.error(
                            "Failed to fetch transcript attachment:",
                            error
                        );
                    }
                }
            }
            // Also handle transcripts embedded directly in message content.
            if (/let\s+channel\s*=\s*["']/.test(message.content)) {
                transcripts.push(message.content);
            }

            for (const raw of transcripts) {
                const result = await importTicketToolTranscript(raw, {
                    replace,
                });
                switch (result.status) {
                    case "created":
                        stats.created += 1;
                        break;
                    case "updated":
                        stats.updated += 1;
                        break;
                    case "duplicate":
                        stats.duplicate += 1;
                        break;
                    case "invalid":
                        stats.invalid += 1;
                        break;
                    default:
                        stats.failed += 1;
                }
            }
        }).catch((error) => {
            console.error("Ticket scrape failed:", error);
            return -1;
        });

        await respondToInteraction(interaction, {
            content: [
                `**Ticket transcript import complete**, scanned ${totalScanned < 0 ? "?" : totalScanned} messages.`,
                `• Imported: **${stats.created}**`,
                replace ? `• Rebuilt: ${stats.updated}` : null,
                `• Already imported: ${stats.duplicate}`,
                stats.invalid ? `• Unreadable transcripts: ${stats.invalid}` : null,
                stats.failed ? `• Failed: ${stats.failed}` : null,
            ]
                .filter(Boolean)
                .join("\n"),
        });
    }
}
