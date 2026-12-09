/* Configs */
import Configuration from "@/Configuration";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import { buildModerationSummaryCard } from "@/utils/moderation/buildSummaryCard";
import {
    DEFAULT_DURATION_PRESETS,
    requestModerationPreview,
} from "@/utils/moderation/requestModerationPreview";

// Dependencies
import { Command } from "@sapphire/framework";
import { Guild, PermissionFlagsBits } from "discord.js";
import { Prisma } from "@/utils/prisma";
import {
    DISCORD_TIMEOUT_MAX_MS,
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
import { ScheduleUnmute } from "@/services/InfractionService/Mutes/Manager";
import { extractEvidenceOptions } from "@/utils/moderation/extractEvidenceOptions";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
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
                    .setName("mute")
                    .setDescription("Mute a user.")
                    .addUserOption((opt) =>
                        opt
                            .setName("user")
                            .setDescription("The user to mute.")
                            .setRequired(true)
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("length")
                            .setDescription("The length of the mute.")
                            .setRequired(false)
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("reason")
                            .setDescription("The reason of the mute.")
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
                        PermissionFlagsBits.ModerateMembers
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
        let selectedDurationMs = 0;
        let selectedDurationLabel = "";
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
        } catch (e) {
            return respondToInteraction(interaction, {
                content: "The user is not in the server.",
            });
        }

        const safety = await validateModerationAction({
            interaction,
            action: "mute",
            target: userMember,
            requireTarget: true,
        });
        if (!safety.ok) {
            return respondToInteraction(interaction, {
                content: safety.reason,
            });
        }

        // Only a mute record owned by THIS guild should block a new mute; a mute
        // from another tenant's guild must not leak here. The Discord timeout
        // check below is already guild-scoped (member is from this guild).
        const activeMutesForUser = await Prisma.activeMute.findMany({
            where: { infractionRecipientId: selectedUser.id },
        });
        const existingActiveMute = filterRecordsByGuild(
            activeMutesForUser,
            interaction.guildId
        )[0];
        if (existingActiveMute || userMember?.isCommunicationDisabled()) {
            return respondToInteraction(interaction, {
                content: existingActiveMute
                    ? `That user already has an active mute record: \`${existingActiveMute.infractionId}\`. Use \`/unmute\` first if this is stale.`
                    : "That user is already timed out in Discord.",
            });
        }

        const preview = await requestModerationPreview({
            interaction,
            actionLabel: "Mute User",
            targetUser: selectedUser,
            reason: selectedReason,
            durationLabel: selectedLength,
            durationPresets: DEFAULT_DURATION_PRESETS.filter(
                (duration) => duration !== "perm"
            ),
            evidenceLinks: evidenceOptions.evidenceLinks,
            evidenceAttachments: evidenceOptions.evidenceAttachments,
        });
        if (!preview.proceed) return;

        const finalLength =
            preview.selectedDuration?.trim() ?? selectedLength?.trim() ?? "";
        if (!finalLength) {
            return respondToInteraction(interaction, {
                content:
                    "Please select a duration from the preview before confirming the mute.",
            });
        }

        if (finalLength.toLowerCase() === "perm") {
            return respondToInteraction(interaction, {
                content:
                    "Discord timeouts require a specific duration. Please pick one of the provided options.",
            });
        }

        try {
            const duration = parseModerationDuration(finalLength, {
                allowPermanent: false,
                maxMs: DISCORD_TIMEOUT_MAX_MS,
                capAtMax: true,
            });
            selectedTime = duration.endTimestamp ?? undefined;
            selectedDurationMs = duration.durationMs ?? 0;
            selectedDurationLabel = duration.capped
                ? duration.label
                : formatDuration(duration.durationMs);
        } catch (e: any) {
            return respondToInteraction(interaction, {
                content: e?.message ?? "Could not validate the selected length.",
            });
        }

        let createdInfractionId: string | null = null;
        let discordTimeoutApplied = false;
        try {
            // Create Infraction Data
            const createInfr = await CreateInfraction({
                infractionType: "MUTE",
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

            // Mute User
            await userMember!.timeout(
                selectedDurationMs,
                selectedReason ?? "<No Reason Provided>"
            );
            discordTimeoutApplied = true;

            // Schedule Mute
            await Prisma.activeMute.upsert({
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
            await ScheduleUnmute(createInfr.infractionId);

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
            console.error("Failed to mute user: ", e);
            let rollbackFailed = false;
            if (discordTimeoutApplied) {
                await userMember!
                    .timeout(null, "Rolling back failed mute persistence")
                    .catch((rollbackError) => {
                        rollbackFailed = true;
                        console.error("Failed to roll back Discord timeout:", rollbackError);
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
                action: "mute",
                targetId: selectedUser.id,
                status: rollbackFailed ? "partial" : "failure",
                infractionId: createdInfractionId,
                reason: selectedReason,
                details: { error: String(e), rollbackFailed },
            });
            return respondToInteraction(interaction, {
                content: rollbackFailed
                    ? "Timeout reached Discord, but database persistence failed and the rollback also failed. Treat this as a partial action and manually inspect the member."
                    : "Failed to mute user. Any Discord-side timeout was rolled back.",
            });
        }

        const summaryCard = buildModerationSummaryCard({
            title: "Mute Applied",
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
                    value: infractionId ?? "Unknown",
                },
            ].filter(Boolean) as { label: string; value: string }[],
        });

        return respondToInteraction(interaction, {
            embeds: [summaryCard],
            content: modlogDelivered
                ? null
                : "Mute succeeded, but the moderation log could not be delivered. Check the moderation log channel.",
        });
    }
}
