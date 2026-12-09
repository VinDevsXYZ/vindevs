import Configuration from "@/Configuration";
import { Prisma } from "@/utils/prisma";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import { buildModerationSummaryCard } from "@/utils/moderation/buildSummaryCard";
import { Subcommand } from "@sapphire/plugin-subcommands";
import { ChatInputCommandInteraction, PermissionFlagsBits } from "discord.js";
import { buildInfractionVisibility } from "@/utils/moderation/guildScope";

const WINDOW_CHOICES = [
    { name: "7 days", value: "7d" },
    { name: "30 days", value: "30d" },
    { name: "90 days", value: "90d" },
    { name: "All time", value: "all" },
] as const;

const MARKETPLACE_STATUSES = [
    "Draft",
    "Pending",
    "Approved",
    "RevisionsRequired",
    "Rejected",
    "Suspended",
    "Archived",
    "Removed",
] as const;

const INFRACTION_TYPES = ["BAN", "SOFTBAN", "KICK", "MUTE", "WARN"] as const;

const resolveWindowStart = (window: string | null) => {
    const normalized = window ?? "30d";
    if (normalized === "all") return null;
    const days = normalized === "7d" ? 7 : normalized === "90d" ? 90 : 30;
    return Date.now() - days * 24 * 60 * 60 * 1000;
};

const formatWindow = (window: string | null) => {
    if (window === "all") return "All time";
    if (window === "7d") return "Last 7 days";
    if (window === "90d") return "Last 90 days";
    return "Last 30 days";
};

const formatDate = (date: Date | null | undefined) =>
    date ? `<t:${Math.floor(date.getTime() / 1000)}:F> (<t:${Math.floor(date.getTime() / 1000)}:R>)` : "Not active";

export default class QuotaCommand extends Subcommand {
    public constructor(
        context: Subcommand.LoaderContext,
        options: Subcommand.Options
    ) {
        super(context, {
            ...options,
            name: "quota",
            subcommands: [
                { name: "marketplace", chatInputRun: "marketplaceCmd" },
                { name: "moderation", chatInputRun: "moderationCmd" },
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
                    .setName("quota")
                    .setDescription("Check marketplace or moderation quota usage.")
                    .addSubcommand((command) =>
                        command
                            .setName("marketplace")
                            .setDescription("Check marketplace posting and mute status.")
                            .addUserOption((opt) =>
                                opt
                                    .setName("user")
                                    .setDescription("User to check. Defaults to you.")
                            )
                            .addStringOption((opt) =>
                                opt
                                    .setName("window")
                                    .setDescription("Quota window.")
                                    .addChoices(...WINDOW_CHOICES)
                            )
                    )
                    .addSubcommand((command) =>
                        command
                            .setName("moderation")
                            .setDescription("Check moderation records and active actions.")
                            .addUserOption((opt) =>
                                opt
                                    .setName("user")
                                    .setDescription("User to check. Defaults to you.")
                            )
                            .addStringOption((opt) =>
                                opt
                                    .setName("window")
                                    .setDescription("Quota window.")
                                    .addChoices(...WINDOW_CHOICES)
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

    public async marketplaceCmd(interaction: ChatInputCommandInteraction) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        const user = interaction.options.getUser("user") ?? interaction.user;
        const window = interaction.options.getString("window");
        const windowStart = resolveWindowStart(window);
        const createdAt = windowStart ? { gte: new Date(windowStart) } : undefined;

        const [profile, total, ...statusCounts] = await Promise.all([
            Prisma.userProfile.findUnique({
                where: { discordId: user.id },
                select: {
                    marketplaceMuteUntil: true,
                    marketplaceMuteReason: true,
                    marketplaceMuteById: true,
                    marketplaceTermsAcceptedAt: true,
                },
            }),
            Prisma.marketplacePost.count({
                where: {
                    author_id: user.id,
                    ...(createdAt ? { createdAt } : {}),
                },
            }),
            ...MARKETPLACE_STATUSES.map((status) =>
                Prisma.marketplacePost.count({
                    where: {
                        author_id: user.id,
                        post_status: status,
                        ...(createdAt ? { createdAt } : {}),
                    },
                })
            ),
        ]);

        const statusLines = MARKETPLACE_STATUSES.map(
            (status, index) => `${status}: ${statusCounts[index] ?? 0}`
        ).join("\n");
        const muteActive =
            profile?.marketplaceMuteUntil &&
            profile.marketplaceMuteUntil.getTime() > Date.now();

        const embed = buildModerationSummaryCard({
            title: "Marketplace Quota",
            description: `${user.username} (${user.id})\n${formatWindow(window)}`,
            fields: [
                { label: "Total Posts", value: String(total) },
                { label: "Status Breakdown", value: statusLines || "No posts." },
                {
                    label: "Submission Mute",
                    value: muteActive
                        ? [
                              `Until: ${formatDate(profile?.marketplaceMuteUntil)}`,
                              profile?.marketplaceMuteReason
                                  ? `Reason: ${profile.marketplaceMuteReason}`
                                  : null,
                              profile?.marketplaceMuteById
                                  ? `By: <@${profile.marketplaceMuteById}>`
                                  : null,
                          ]
                              .filter(Boolean)
                              .join("\n")
                        : "Not active",
                },
                {
                    label: "Terms",
                    value: profile?.marketplaceTermsAcceptedAt
                        ? `Accepted ${formatDate(profile.marketplaceTermsAcceptedAt)}`
                        : "Not accepted",
                },
            ],
        });

        return respondToInteraction(interaction, {
            embeds: [embed],
            content: null,
        });
    }

    public async moderationCmd(interaction: ChatInputCommandInteraction) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        const user = interaction.options.getUser("user") ?? interaction.user;
        const window = interaction.options.getString("window");
        const windowStart = resolveWindowStart(window);
        const contextGuildId = interaction.guildId;

        // Quota figures follow the unified cross-guild banner, honouring this
        // guild's participation scope (a fully opted-out "local" guild sees only
        // its own; opted-out guilds' records stay private). Records are fetched
        // then filtered in memory (scope + window) to stay correct with legacy
        // rows and the datastore's filter semantics.
        const isVisible = await buildInfractionVisibility(contextGuildId);
        const withinWindow = (timestampMs: string | null | undefined) =>
            !windowStart || Number(timestampMs) >= windowStart;
        const withinWindowDate = (date: Date) =>
            !windowStart || date.getTime() >= windowStart;

        const [
            activeBansForUser,
            activeMutesForUser,
            receivedInfractions,
            authoredInfractions,
            targetNotes,
            authoredNotes,
        ] = await Promise.all([
            Prisma.activeBan.findMany({
                where: { infractionRecipientId: user.id },
            }),
            Prisma.activeMute.findMany({
                where: { infractionRecipientId: user.id },
            }),
            Prisma.userInfraction.findMany({
                where: { infractionRecipientId: user.id },
            }),
            Prisma.userInfraction.findMany({
                where: { infractionAuthorId: user.id },
            }),
            Prisma.moderationNote.findMany({ where: { targetId: user.id } }),
            Prisma.moderationNote.findMany({ where: { authorId: user.id } }),
        ]);

        const activeBan =
            activeBansForUser.filter((row) => isVisible(row.guildId))[0] ?? null;
        const activeMute =
            activeMutesForUser.filter((row) => isVisible(row.guildId))[0] ?? null;

        const scopedReceived = receivedInfractions.filter(
            (infraction) =>
                isVisible(infraction.guildId) &&
                withinWindow(infraction.issuedTimestamp)
        );
        const scopedAuthored = authoredInfractions.filter(
            (infraction) =>
                isVisible(infraction.guildId) &&
                withinWindow(infraction.issuedTimestamp)
        );
        const receivedTotal = scopedReceived.length;
        const authoredTotal = scopedAuthored.length;
        const notesReceived = targetNotes.filter(
            (note) =>
                isVisible(note.guildId) && withinWindowDate(note.createdAt)
        ).length;
        const notesAuthored = authoredNotes.filter(
            (note) =>
                isVisible(note.guildId) && withinWindowDate(note.createdAt)
        ).length;

        const typeLines = INFRACTION_TYPES.map(
            (type) =>
                `${type}: ${scopedReceived.filter((infraction) => infraction.infractionType === type).length}`
        ).join("\n");

        const embed = buildModerationSummaryCard({
            title: "Moderation Quota",
            description: `${user.username} (${user.id})\n${formatWindow(window)}`,
            fields: [
                {
                    label: "Active Actions",
                    value: [
                        activeBan
                            ? `Ban: \`${activeBan.infractionId}\`${activeBan.endTimestamp ? ` until <t:${Math.floor(Number(activeBan.endTimestamp) / 1000)}:R>` : " (permanent)"}`
                            : "Ban: none",
                        activeMute
                            ? `Mute: \`${activeMute.infractionId}\`${activeMute.endTimestamp ? ` until <t:${Math.floor(Number(activeMute.endTimestamp) / 1000)}:R>` : ""}`
                            : "Mute: none",
                    ].join("\n"),
                },
                { label: "Received Infractions", value: String(receivedTotal) },
                { label: "Received Breakdown", value: typeLines },
                { label: "Authored Actions", value: String(authoredTotal) },
                {
                    label: "Notes",
                    value: `Received: ${notesReceived}\nAuthored: ${notesAuthored}`,
                },
            ],
        });

        return respondToInteraction(interaction, {
            embeds: [embed],
            content: null,
        });
    }
}
