/* Configs */
import Configuration from "@/Configuration";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";

// Dependencies
import { Command } from "@sapphire/framework";
import { Guild, PermissionFlagsBits } from "discord.js";
import { Prisma } from "@/utils/prisma";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import { buildModerationSummaryCard } from "@/utils/moderation/buildSummaryCard";
import {
    DEFAULT_DURATION_PRESETS,
    requestModerationPreview,
} from "@/utils/moderation/requestModerationPreview";
import {
    formatDuration,
    parseModerationDuration,
} from "@/utils/moderation/duration";

/* Functions */
import InfractionMessage, {
    buildInfractionAppealRow,
} from "@/services/InfractionService/Generators/containers/InfractionMessage";
import {
    CreateInfraction,
    SendModlog,
} from "@/services/InfractionService/Infractions/Manager";
import { ScheduleUnban } from "@/services/InfractionService/Bans/Manager";
import { extractEvidenceOptions } from "@/utils/moderation/extractEvidenceOptions";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    isDiscordUnknownMemberError,
    recordModerationAudit,
    validateModerationAction,
} from "@/utils/moderation/commandSafety";
import {
    filterRecordsByGuild,
    isProductionGuild,
} from "@/utils/moderation/guildScope";

export default class extends Command {
    /* Constructor */
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options
    ) {
        super(context, { ...options });
    }

    /* Register Command */
    public override async registerApplicationCommands(
        registry: Command.Registry
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                builder
                    .setName("ban")
                    .setDescription("Ban a user.")
                    .addUserOption((opt) =>
                        opt
                            .setName("user")
                            .setDescription("The user to ban.")
                            .setRequired(true)
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("length")
                            .setDescription("The length of the ban.")
                            .setRequired(false)
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("reason")
                            .setDescription("The reason of the ban.")
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("evidence-link")
                            .setDescription("Link to supporting evidence.")
                    )
                    .addAttachmentOption((opt) =>
                        opt
                            .setName("evidence-file")
                            .setDescription("Upload a supporting attachment.")
                    )
                    .setDefaultMemberPermissions(
                        PermissionFlagsBits.BanMembers
                    ),
            {
                includeWebsiteGuilds: true,
                additionalGuildIds: [Configuration.discordApp.servers.main],
            }
        );
    }

    /* Chat Input Run */
    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        // Variables
        const selectedUser = interaction.options.getUser("user", true);
        const selectedLength = interaction.options.getString("length", false);
        const selectedReason = interaction.options.getString("reason", false);
        const evidenceOptions = extractEvidenceOptions(interaction);
        let selectedTime: string | undefined;
        let selectedDurationLabel = "Permanent";
        let infractionId;
        let modlogDelivered = false;

        // Superuser immunity applies only inside VinDevs-owned guilds; customer
        // guilds must be able to moderate any member of their own server.
        if (
            isProductionGuild(interaction.guildId) &&
            canManageVinDevsStaff(selectedUser.id)
        ) {
            return respondToInteraction(interaction, {
                content: "Superusers cannot be moderated.",
            });
        }

        // Hierarchy Check
        const userGuild = interaction.guild as Guild;
        // Fetch Member
        let userMember = userGuild.members.cache.get(selectedUser.id);
        try {
            if (!userMember) {
                const tempMember = await userGuild.members.fetch(
                    selectedUser.id
                );
                if (tempMember) {
                    userMember = tempMember;
                }
            }
        } catch (error) {
            if (!isDiscordUnknownMemberError(error)) {
                return respondToInteraction(interaction, {
                    content:
                        "Could not verify the target member or role hierarchy. No action was taken.",
                });
            }
        }

        const safety = await validateModerationAction({
            interaction,
            action: "ban",
            target: userMember,
        });
        if (!safety.ok) {
            return respondToInteraction(interaction, {
                content: safety.reason,
            });
        }

        // Only a ban record owned by THIS guild should block a new ban. A ban
        // issued in another tenant's guild must not leak its infraction ID here
        // or make the user un-bannable in this server.
        const activeBansForUser = await Prisma.activeBan.findMany({
            where: { infractionRecipientId: selectedUser.id },
        });
        const existingActiveBan = filterRecordsByGuild(
            activeBansForUser,
            interaction.guildId
        )[0];
        if (existingActiveBan) {
            return respondToInteraction(interaction, {
                content: `That user already has an active ban record in this server: \`${existingActiveBan.infractionId}\`. Use \`/unban\` first if this is stale.`,
            });
        }

        const preview = await requestModerationPreview({
            interaction,
            actionLabel: "Ban User",
            targetUser: selectedUser,
            reason: selectedReason,
            durationLabel: selectedLength,
            durationPresets: DEFAULT_DURATION_PRESETS,
            evidenceLinks: evidenceOptions.evidenceLinks,
            evidenceAttachments: evidenceOptions.evidenceAttachments,
        });
        if (!preview.proceed) return;

        const finalLength =
            preview.selectedDuration?.trim() ?? selectedLength?.trim() ?? "";
        if (!finalLength) {
            return respondToInteraction(interaction, {
                content:
                    "Please select a duration from the preview before confirming the ban.",
            });
        }

        try {
            const duration = parseModerationDuration(finalLength, {
                allowPermanent: true,
            });
            selectedTime = duration.endTimestamp ?? undefined;
            selectedDurationLabel = formatDuration(
                duration.durationMs,
                duration.permanent
            );
        } catch (e: any) {
            return respondToInteraction(interaction, {
                content: e?.message ?? "Could not validate the selected length.",
            });
        }

        let createdInfractionId: string | null = null;
        let discordBanApplied = false;
        try {
            // Create Infraction Data
            const createInfr = await CreateInfraction({
                infractionType: "BAN",
                infractionReason: selectedReason || undefined,
                evidenceLinks: evidenceOptions.evidenceLinks,
                evidenceAttachments: evidenceOptions.evidenceAttachments,

                infractionAuthorId: interaction.user.id,
                infractionRecipientId: selectedUser.id,

                guildId: interaction.guildId ?? undefined,

                startTimestamp: String(Date.now()),
                endTimestamp: selectedTime,
            });
            if (!createInfr) {
                throw new Error("Failed to create infraction.");
            }
            createdInfractionId = createInfr.infractionId;

            // Ban User
            await interaction.guild!.bans.create(selectedUser.id, {
                reason: selectedReason ?? "<No Reason Provided>",
            });
            discordBanApplied = true;

            // Schedule Ban
            await Prisma.activeBan.upsert({
                where: { infractionId: createInfr.infractionId },
                update: {
                    infractionRecipientId: createInfr.infractionRecipientId,
                    guildId: interaction.guildId ?? undefined,
                    issuedTimestamp: createInfr.issuedTimestamp,
                    endTimestamp: createInfr.endTimestamp,
                },
                create: {
                    infractionId: createInfr.infractionId,
                    infractionRecipientId: createInfr.infractionRecipientId,
                    guildId: interaction.guildId ?? undefined,
                    issuedTimestamp: createInfr.issuedTimestamp,
                    endTimestamp: createInfr.endTimestamp,
                },
            });
            await ScheduleUnban(createInfr.infractionId);

            // Send Modlog
            modlogDelivered = Boolean(
                await SendModlog(createInfr.infractionId, interaction.guildId ?? null)
            );

            // Send Infraction Message
            try {
                const generatedMessage = await InfractionMessage(
                    createInfr.infractionId
                );
                if (generatedMessage) {
                    await selectedUser.send({
                        embeds: [generatedMessage],
                        components: [
                            buildInfractionAppealRow(createInfr.infractionId),
                        ],
                    });
                }
            } catch (e) {
                console.error("Failed to send infraction messages: " + e);
            }

            infractionId = createInfr.infractionId;
        } catch (e) {
            console.error("Failed to ban user: ", e);
            let rollbackFailed = false;
            if (discordBanApplied) {
                await interaction.guild!.bans
                    .remove(selectedUser.id, "Rolling back failed ban persistence")
                    .catch((rollbackError) => {
                        rollbackFailed = true;
                        console.error("Failed to roll back Discord ban:", rollbackError);
                    });
            }
            if (createdInfractionId) {
                await Prisma.userInfraction
                    .delete({ where: { infractionId: createdInfractionId } })
                    .catch(() => null);
            }
            await recordModerationAudit({
                guildId: interaction.guildId!,
                actorId: interaction.user.id,
                action: "ban",
                targetId: selectedUser.id,
                status: rollbackFailed ? "partial" : "failure",
                infractionId: createdInfractionId,
                reason: selectedReason,
                details: { error: String(e), rollbackFailed },
            });
            return respondToInteraction(interaction, {
                content: rollbackFailed
                    ? "Ban reached Discord, but database persistence failed and the rollback also failed. Treat this as a partial action and manually inspect the ban list."
                    : "Failed to ban user. Any Discord-side change was rolled back.",
            });
        }

        const summaryCard = buildModerationSummaryCard({
            title: "Ban Issued",
            fields: [
                {
                    label: "User",
                    value: `${selectedUser.username} (${selectedUser.id})`,
                },
                {
                    label: "Reason",
                    value: selectedReason ?? "`<No Reason Provided>`",
                },
                selectedTime
                    ? {
                          label: "Ends",
                          value: `<t:${Math.floor(
                              Number(selectedTime) / 1000
                          )}:F>`,
                      }
                    : null,
                {
                    label: "Duration",
                    value: selectedDurationLabel,
                },
                {
                    label: "Infraction ID",
                    value: infractionId!,
                },
            ].filter(Boolean) as { label: string; value: string }[],
        });

        return respondToInteraction(interaction, {
            embeds: [summaryCard],
            content: modlogDelivered
                ? null
                : "Ban succeeded, but the moderation log could not be delivered. Check the moderation log channel.",
        });
    }
}
