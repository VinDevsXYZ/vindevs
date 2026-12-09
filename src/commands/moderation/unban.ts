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
import { requestModerationPreview } from "@/utils/moderation/requestModerationPreview";

/* Functions */
import {
    SendModlog,
} from "@/services/InfractionService/Infractions/Manager";
import { ClearScheduledUnban } from "@/services/InfractionService/Bans/Manager";
import {
    formatModerationError,
    recordModerationAudit,
    validateModerationAction,
} from "@/utils/moderation/commandSafety";
import { filterRecordsByGuild } from "@/utils/moderation/guildScope";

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
                    .setName("unban")
                    .setDescription("Unban a user.")
                    .addUserOption((opt) =>
                        opt
                            .setName("user")
                            .setDescription("The user to unban.")
                            .setRequired(true)
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("reason")
                            .setDescription("The reason for the unban.")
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
        const selectedReason = interaction.options.getString("reason", false);

        // Hierarchy Check
        const userGuild = interaction.guild as Guild;
        const safety = await validateModerationAction({
            interaction,
            action: "unban",
        });
        if (!safety.ok) {
            return respondToInteraction(interaction, {
                content: safety.reason,
            });
        }

        // Fetch Active Ban, only this guild's record is actionable here.
        const activeBansForUser = await Prisma.activeBan.findMany({
            where: {
                infractionRecipientId: selectedUser.id,
            },
        });
        let activeBan: (typeof activeBansForUser)[number] | null =
            filterRecordsByGuild(activeBansForUser, interaction.guildId)[0] ??
            null;

        // Check Banned
        let isBanned: boolean;
        try {
            await userGuild.bans.fetch(selectedUser.id);
            isBanned = true;
        } catch (e) {
            isBanned = false;
        }

        // If there is no guild-scoped record but the user is genuinely banned in
        // this guild, adopt a legacy row that predates guild capture (guildId
        // null) so we still clean it up and reverse it instead of orphaning it.
        if (!activeBan && isBanned) {
            activeBan =
                activeBansForUser.find((row) => row.guildId == null) ?? null;
        }

        // isBanned Check
        if (!activeBan && !isBanned) {
            return respondToInteraction(interaction, {
                content: "This user is not banned.",
            });
        }

        const preview = await requestModerationPreview({
            interaction,
            actionLabel: "Unban User",
            targetUser: selectedUser,
            reason: selectedReason,
            extraFields: [
                {
                    name: "Original Infraction",
                    value: activeBan?.infractionId ?? "Manual or unknown ban",
                },
            ],
        });
        if (!preview.proceed) return;

        let modlogDelivered = false;
        let discordUnbanApplied = false;
        // Remove Ban
        try {
            await userGuild.bans.remove(
                selectedUser.id,
                selectedReason ?? "<No Reason Provided>"
            );
            discordUnbanApplied = true;

            if (activeBan) {
                await Prisma.$transaction([
                    Prisma.userInfraction.update({
                        where: { infractionId: activeBan.infractionId },
                        data: {
                            infractionReversed: true,
                            infractionReversalReason: selectedReason || undefined,
                        },
                    }),
                    Prisma.activeBan.delete({
                        where: { infractionId: activeBan.infractionId },
                    }),
                ]);

                // Cancel the pending auto-unban timer for this ban.
                ClearScheduledUnban(activeBan.infractionId);

                modlogDelivered = Boolean(
                    await SendModlog(activeBan.infractionId, interaction.guildId ?? null)
                );
            } else {
                const modlogEmbed = buildModerationSummaryCard({
                    title: "Unban Executed",
                    description:
                        "No active infraction record was found. Logged as manual unban.",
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
                action: "unban",
                targetId: selectedUser.id,
                status: modlogDelivered ? "success" : "partial",
                infractionId: activeBan?.infractionId,
                reason: selectedReason,
                details: { modlogDelivered },
            });
        } catch (e) {
            console.error("Failed to unban user: ", e);
            await recordModerationAudit({
                guildId: interaction.guildId!,
                actorId: interaction.user.id,
                action: "unban",
                targetId: selectedUser.id,
                status: discordUnbanApplied ? "partial" : "failure",
                infractionId: activeBan?.infractionId,
                reason: selectedReason,
                details: { error: formatModerationError(e), discordUnbanApplied },
            });
            return respondToInteraction(interaction, {
                content: discordUnbanApplied
                    ? `Discord unbanned the user, but database persistence failed. Treat this as a partial action and inspect the active ban record. ${formatModerationError(e)}`
                    : `Failed to unban user. ${formatModerationError(e)}`,
            });
        }

        const summaryCard = buildModerationSummaryCard({
            title: "Unban Complete",
            fields: [
                {
                    label: "User",
                    value: `${selectedUser.username} (${selectedUser.id})`,
                },
                {
                    label: "Reason",
                    value: selectedReason ?? "`<No Reason Provided>`",
                },
                activeBan?.infractionId
                    ? {
                          label: "Original Infraction",
                          value: activeBan.infractionId,
                      }
                    : null,
            ].filter(Boolean) as { label: string; value: string }[],
        });

        return respondToInteraction(interaction, {
            embeds: [summaryCard],
            content: modlogDelivered
                ? null
                : "Unban succeeded, but the moderation log could not be delivered. Check the moderation log channel.",
        });
    }
}
