/* Configs */
import Configuration from "@/Configuration";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import { buildModerationSummaryCard } from "@/utils/moderation/buildSummaryCard";

// Dependencies
import { Command } from "@sapphire/framework";
import { Guild, PermissionFlagsBits } from "discord.js";
import { Prisma } from "@/utils/prisma";

/* Functions */
import {
    SendModlog,
} from "@/services/InfractionService/Infractions/Manager";
import { requestModerationPreview } from "@/utils/moderation/requestModerationPreview";
import {
    formatModerationError,
    recordModerationAudit,
    validateModerationAction,
} from "@/utils/moderation/commandSafety";
import { filterRecordsByGuild } from "@/utils/moderation/guildScope";
import { ClearScheduledMute } from "@/services/InfractionService/Mutes/Manager";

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
                    .setName("unmute")
                    .setDescription("Unmute a user.")
                    .addUserOption((opt) =>
                        opt
                            .setName("user")
                            .setDescription("The user to unmute.")
                            .setRequired(true)
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("reason")
                            .setDescription("The reason for the unmute.")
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
        const selectedReason = interaction.options.getString("reason", false);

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

        if (!userMember) {
            return respondToInteraction(interaction, {
                content: "Could not find the specified user in this guild.",
            });
        }

        const safety = await validateModerationAction({
            interaction,
            action: "unmute",
            target: userMember,
            requireTarget: true,
        });
        if (!safety.ok) {
            return respondToInteraction(interaction, {
                content: safety.reason,
            });
        }

        // Only this guild's mute record is actionable here, a mute in another
        // tenant's guild must not be reversed/deleted from here.
        const activeMutesForUser = await Prisma.activeMute.findMany({
            where: {
                infractionRecipientId: selectedUser.id,
            },
        });
        let activeMute: (typeof activeMutesForUser)[number] | null =
            filterRecordsByGuild(activeMutesForUser, interaction.guildId)[0] ??
            null;

        // If there is no guild-scoped record but the user is genuinely timed out
        // in this guild, adopt a legacy row that predates guild capture (guildId
        // null) so we still clean it up and reverse it instead of orphaning it.
        if (!activeMute && userMember.isCommunicationDisabled()) {
            activeMute =
                activeMutesForUser.find((row) => row.guildId == null) ?? null;
        }

        // Check if user is muted
        if (!activeMute && !userMember.isCommunicationDisabled()) {
            return respondToInteraction(interaction, {
                content: "This user is not muted.",
            });
        }

        const preview = await requestModerationPreview({
            interaction,
            actionLabel: "Unmute User",
            targetUser: selectedUser,
            reason: selectedReason,
            extraFields: [
                {
                    name: "Active Infraction",
                    value: activeMute?.infractionId ?? "None found",
                },
            ],
        });
        if (!preview.proceed) return;

        let modlogDelivered = false;
        let discordUnmuteApplied = false;
        try {
            await userMember.timeout(
                null,
                selectedReason ?? "<No Reason Provided>"
            );
            discordUnmuteApplied = true;

            if (activeMute) {
                await Prisma.$transaction([
                    Prisma.userInfraction.update({
                        where: { infractionId: activeMute.infractionId },
                        data: {
                            infractionReversed: true,
                            infractionReversalReason: selectedReason || undefined,
                        },
                    }),
                    Prisma.activeMute.delete({
                        where: { infractionId: activeMute.infractionId },
                    }),
                ]);

                // Cancel the pending auto-unmute timer so it does not fire later
                // against the now-deleted record.
                ClearScheduledMute(activeMute.infractionId);

                modlogDelivered = Boolean(
                    await SendModlog(activeMute.infractionId, interaction.guildId ?? null)
                );
            } else {
                const modlogEmbed = buildModerationSummaryCard({
                    title: "Unmute Executed",
                    description:
                        "No active mute record was found. Logged as manual unmute.",
                    fields: [
                        {
                            label: "User",
                            value: `${selectedUser.username} (${selectedUser.id})`,
                        },
                        {
                            label: "Reason",
                            value: selectedReason ?? "`<No Reason Provided>`",
                        },
                    ],
                });
                modlogDelivered = Boolean(
                    await SendModlog(modlogEmbed, interaction.guildId ?? null)
                );
            }
            await recordModerationAudit({
                guildId: interaction.guildId!,
                actorId: interaction.user.id,
                action: "unmute",
                targetId: selectedUser.id,
                status: modlogDelivered ? "success" : "partial",
                infractionId: activeMute?.infractionId,
                reason: selectedReason,
                details: { modlogDelivered },
            });
        } catch (e) {
            console.error("Failed to unmute user: ", e);
            await recordModerationAudit({
                guildId: interaction.guildId!,
                actorId: interaction.user.id,
                action: "unmute",
                targetId: selectedUser.id,
                status: discordUnmuteApplied ? "partial" : "failure",
                infractionId: activeMute?.infractionId,
                reason: selectedReason,
                details: { error: formatModerationError(e), discordUnmuteApplied },
            });
            return respondToInteraction(interaction, {
                content: discordUnmuteApplied
                    ? `Discord removed the timeout, but database persistence failed. Treat this as a partial action and inspect the active mute record. ${formatModerationError(e)}`
                    : `Failed to unmute user. ${formatModerationError(e)}`,
            });
        }

        const summaryCard = buildModerationSummaryCard({
            title: "Unmute Complete",
            fields: [
                {
                    label: "User",
                    value: `${selectedUser.username} (${selectedUser.id})`,
                },
                {
                    label: "Reason",
                    value: selectedReason ?? "`<No Reason Provided>`",
                },
                activeMute?.infractionId
                    ? {
                          label: "Original Infraction",
                          value: activeMute.infractionId,
                      }
                    : null,
            ].filter(Boolean) as { label: string; value: string }[],
        });

        return respondToInteraction(interaction, {
            embeds: [summaryCard],
            content: modlogDelivered
                ? null
                : "Unmute succeeded, but the moderation log could not be delivered. Check the moderation log channel.",
        });
    }
}
