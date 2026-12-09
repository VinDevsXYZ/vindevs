/* Configs */
import Configuration from "@/Configuration";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import { buildModerationSummaryCard } from "@/utils/moderation/buildSummaryCard";
import { requestModerationPreview } from "@/utils/moderation/requestModerationPreview";

// Dependencies
import { Command } from "@sapphire/framework";
import { PermissionFlagsBits, type Guild } from "discord.js";

/* Functions */
import InfractionMessage, {
    buildInfractionAppealRow,
} from "@/services/InfractionService/Generators/containers/InfractionMessage";
import {
    CreateInfraction,
    SendModlog,
} from "@/services/InfractionService/Infractions/Manager";
import { extractEvidenceOptions } from "@/utils/moderation/extractEvidenceOptions";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    formatModerationError,
    recordModerationAudit,
    validateModerationAction,
} from "@/utils/moderation/commandSafety";
import { isProductionGuild } from "@/utils/moderation/guildScope";
import { Prisma } from "@/utils/prisma";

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
                    .setName("kick")
                    .setDescription("Kick a user.")
                    .addUserOption((opt) =>
                        opt
                            .setName("user")
                            .setDescription("The user to kick.")
                            .setRequired(true)
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("reason")
                            .setDescription("The reason of the kick.")
                            .setRequired(true)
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
                        PermissionFlagsBits.KickMembers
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
        const selectedReason = interaction.options.getString("reason", true);
        const evidenceOptions = extractEvidenceOptions(interaction);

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
            action: "kick",
            target: userMember,
            requireTarget: true,
        });
        if (!safety.ok) {
            return respondToInteraction(interaction, {
                content: safety.reason,
            });
        }

        const preview = await requestModerationPreview({
            interaction,
            actionLabel: "Kick User",
            targetUser: selectedUser,
            reason: selectedReason,
            evidenceLinks: evidenceOptions.evidenceLinks,
            evidenceAttachments: evidenceOptions.evidenceAttachments,
        });
        if (!preview.proceed) return;

        // Create Infraction
        const newInfraction = await CreateInfraction({
            infractionType: "KICK",
            infractionReason: selectedReason ?? undefined,
            evidenceLinks: evidenceOptions.evidenceLinks,
            evidenceAttachments: evidenceOptions.evidenceAttachments,

            infractionAuthorId: interaction.user.id,
            infractionRecipientId: selectedUser.id,

            guildId: interaction.guildId ?? undefined,

            startTimestamp: String(Date.now()),
        });
        if (!newInfraction) {
            return respondToInteraction(interaction, {
                content: "Failed to create infraction.",
            });
        }

        // Generate + deliver the infraction DM BEFORE the kick removes the user
        // from the guild. After the kick the bot no longer shares a guild with
        // them and Discord rejects the DM (error 50007), so notifying afterwards
        // would silently fail in the common single-mutual-guild case. (Same
        // ordering as softban.) A rare failed kick may leave a slightly-early DM,
        // an accepted trade-off vs. losing delivery entirely.
        const generatedMessage = await InfractionMessage(
            newInfraction.infractionId
        );
        try {
            if (generatedMessage) {
                await selectedUser.send({
                    embeds: [generatedMessage],
                    components: [
                        buildInfractionAppealRow(newInfraction.infractionId),
                    ],
                });
            } else {
                await selectedUser.send(
                    [
                        "You have been kicked.",
                        `Reason: ${selectedReason ?? "`<No Reason Provided>`"}`,
                        `Infraction ID: ${newInfraction.infractionId}`,
                    ].join("\n")
                );
            }
        } catch (e) {
            console.error("Failed to send infraction messages: " + e);
        }

        // Kick User
        try {
            await userMember!.kick(selectedReason ?? "<No Reason Provided>");
        } catch (e) {
            console.error("Failed to kick user: ", e);
            await Prisma.userInfraction
                .delete({ where: { infractionId: newInfraction.infractionId } })
                .catch(() => null);
            await recordModerationAudit({
                guildId: interaction.guildId!,
                actorId: interaction.user.id,
                action: "kick",
                targetId: selectedUser.id,
                status: "failure",
                reason: selectedReason,
                details: { error: formatModerationError(e) },
            });
            return respondToInteraction(interaction, {
                content: `Failed to kick user. ${formatModerationError(e)}`,
            });
        }

        const modlogDelivered = Boolean(
            await SendModlog(newInfraction.infractionId, interaction.guildId ?? null)
        );

        const summaryCard = buildModerationSummaryCard({
            title: "Kick Completed",
            fields: [
                {
                    label: "User",
                    value: `${selectedUser.username} (${selectedUser.id})`,
                },
                {
                    label: "Reason",
                    value: selectedReason ?? "`<No Reason Provided>`",
                },
                {
                    label: "Infraction ID",
                    value: newInfraction.infractionId,
                },
            ],
        });

        return respondToInteraction(interaction, {
            embeds: [summaryCard],
            content: modlogDelivered
                ? null
                : "Kick succeeded, but the moderation log could not be delivered. Check the moderation log channel.",
        });
    }
}
