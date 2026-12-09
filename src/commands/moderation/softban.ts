/* Configs */
import Configuration from "@/Configuration";

/* Dependencies */
import { Command } from "@sapphire/framework";
import { DiscordAPIError, Guild, PermissionFlagsBits } from "discord.js";
import { Prisma } from "@/utils/prisma";

/* Functions */
import InfractionMessage, {
    buildInfractionAppealRow,
} from "@/services/InfractionService/Generators/containers/InfractionMessage";
import {
    CreateInfraction,
    SendModlog,
} from "@/services/InfractionService/Infractions/Manager";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import { extractEvidenceOptions } from "@/utils/moderation/extractEvidenceOptions";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import { buildModerationSummaryCard } from "@/utils/moderation/buildSummaryCard";
import { requestModerationPreview } from "@/utils/moderation/requestModerationPreview";
import { ScheduleUnban } from "@/services/InfractionService/Bans/Manager";
import {
    recordModerationAudit,
    validateModerationAction,
} from "@/utils/moderation/commandSafety";
import { isProductionGuild } from "@/utils/moderation/guildScope";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The whole point of a softban is that the unban ALWAYS lands, leaving someone
// banned would turn it into a permanent ban. So we retry aggressively, treat
// "Unknown Ban" (already not banned) as success, and finish with a verification
// that the user really is unbanned before reporting failure.
const removeSoftbanWithRetry = async (
    guild: Guild,
    userId: string,
    reason: string
) => {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
            await guild.bans.remove(userId, reason);
            return true;
        } catch (error) {
            // 10026 = Unknown Ban: the user is not banned, i.e. the goal is met.
            if (error instanceof DiscordAPIError && error.code === 10026) {
                return true;
            }
            lastError = error;
            await sleep(500 * (attempt + 1));
        }
    }
    // Last-ditch verification: if the ban is already gone despite the errors,
    // the softban succeeded regardless of what the remove calls reported.
    try {
        await guild.bans.fetch(userId);
    } catch (error) {
        if (error instanceof DiscordAPIError && error.code === 10026) {
            return true;
        }
    }
    console.error("Softban cleanup failed after retries:", lastError);
    return false;
};

export default class extends Command {
    public constructor(context: Command.LoaderContext, options: Command.Options) {
        super(context, { ...options });
    }

    public override async registerApplicationCommands(
        registry: Command.Registry
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                builder
                    .setName("softban")
                    .setDescription("Softban a user (ban, purge, and immediately unban).")
                    .addUserOption((opt) =>
                        opt
                            .setName("user")
                            .setDescription("The user to softban.")
                            .setRequired(true)
                    )
                    .addIntegerOption((opt) =>
                        opt
                            .setName("prunedays")
                            .setDescription("Number of days of messages to remove (0-7).")
                            .setMinValue(0)
                            .setMaxValue(7)
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("reason")
                            .setDescription("Reason for the softban.")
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

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        const selectedUser = interaction.options.getUser("user", true);
        const pruneDays = interaction.options.getInteger("prunedays") ?? 1;
        const selectedReason = interaction.options.getString("reason", false);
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

        const userGuild = interaction.guild as Guild;
        let userMember = userGuild.members.cache.get(selectedUser.id);
        try {
            if (!userMember) {
                userMember = await userGuild.members.fetch(selectedUser.id);
            }
        } catch (error) {
            return respondToInteraction(interaction, {
                content: "That user is not currently a member of this guild.",
            });
        }

        const safety = await validateModerationAction({
            interaction,
            action: "softban",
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
            actionLabel: "Softban User",
            targetUser: selectedUser,
            reason: selectedReason,
            evidenceLinks: evidenceOptions.evidenceLinks,
            evidenceAttachments: evidenceOptions.evidenceAttachments,
            extraFields: [
                {
                    name: "Messages Removed",
                    value: `${pruneDays} day(s)`,
                },
            ],
        });
        if (!preview.proceed) return;

        const createInfr = await CreateInfraction({
            infractionType: "SOFTBAN",
            infractionReason: selectedReason ?? undefined,
            evidenceLinks: evidenceOptions.evidenceLinks,
            evidenceAttachments: evidenceOptions.evidenceAttachments,
            infractionAuthorId: interaction.user.id,
            infractionRecipientId: selectedUser.id,
            guildId: interaction.guildId ?? undefined,
            startTimestamp: String(Date.now()),
        });
        if (!createInfr) {
            return respondToInteraction(interaction, {
                content: "Failed to create infraction record.",
            });
        }

        // Notify the user BEFORE the ban removes them from the guild. Once a
        // softban kicks the member out and the bot no longer shares a guild with
        // them, Discord rejects the DM, so a DM sent after the ban+unban would
        // never arrive.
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
        } catch (error) {
            console.error("Failed to deliver infraction message:", error);
        }

        const pruneSeconds = Math.min(Math.max(pruneDays, 0), 7) * 86_400;

        let unbanned = false;
        try {
            await userGuild.members.ban(selectedUser.id, {
                reason: selectedReason ?? "Softban executed",
                deleteMessageSeconds: pruneSeconds,
            });
            unbanned = await removeSoftbanWithRetry(
                userGuild,
                selectedUser.id,
                "Softban completed"
            );
        } catch (error) {
            console.error("Failed to softban user:", error);
            await Prisma.userInfraction
                .delete({ where: { infractionId: createInfr.infractionId } })
                .catch(() => null);
            await recordModerationAudit({
                guildId: interaction.guildId!,
                actorId: interaction.user.id,
                action: "softban",
                targetId: selectedUser.id,
                status: "failure",
                infractionId: createInfr.infractionId,
                reason: selectedReason,
                details: { error: String(error) },
            });
            return respondToInteraction(interaction, {
                content: "Failed to softban the user.",
            });
        }

        if (!unbanned) {
            const failsafeEnd = String(Date.now() + 2 * 60 * 1000);
            await Prisma.userInfraction
                .update({
                    where: { infractionId: createInfr.infractionId },
                    data: { endTimestamp: failsafeEnd },
                })
                .catch(() => null);
            const activeBanRecord = await Prisma.activeBan
                .upsert({
                    where: { infractionId: createInfr.infractionId },
                    update: {
                        infractionRecipientId: selectedUser.id,
                        guildId: interaction.guildId ?? undefined,
                        issuedTimestamp: createInfr.issuedTimestamp,
                        endTimestamp: failsafeEnd,
                    },
                    create: {
                        infractionId: createInfr.infractionId,
                        infractionRecipientId: selectedUser.id,
                        guildId: interaction.guildId ?? undefined,
                        issuedTimestamp: createInfr.issuedTimestamp,
                        endTimestamp: failsafeEnd,
                    },
                })
                .catch(() => null);
            if (!activeBanRecord) {
                const emergencyUnban = await removeSoftbanWithRetry(
                    userGuild,
                    selectedUser.id,
                    "Softban emergency cleanup after persistence failure"
                );
                await recordModerationAudit({
                    guildId: interaction.guildId!,
                    actorId: interaction.user.id,
                    action: "softban",
                    targetId: selectedUser.id,
                    status: emergencyUnban ? "partial" : "failure",
                    infractionId: createInfr.infractionId,
                    reason: selectedReason,
                    details: {
                        immediateUnbanFailed: true,
                        activeBanPersistenceFailed: true,
                        emergencyUnban,
                    },
                });
                return respondToInteraction(interaction, {
                    content: emergencyUnban
                        ? "Softban completed after an emergency unban, but the failsafe database record could not be persisted. Inspect database health."
                        : "Critical partial softban: Discord still shows the user banned and the failsafe database record could not be persisted. Manually unban the user and inspect database health.",
                });
            }
            await ScheduleUnban(createInfr.infractionId);
            const partialModlog = await SendModlog(
                createInfr.infractionId,
                interaction.guildId ?? null
            );
            await recordModerationAudit({
                guildId: interaction.guildId!,
                actorId: interaction.user.id,
                action: "softban",
                targetId: selectedUser.id,
                status: "partial",
                infractionId: createInfr.infractionId,
                reason: selectedReason,
                details: {
                    immediateUnbanFailed: true,
                    failsafeEnd,
                    modlogDelivered: Boolean(partialModlog),
                },
            });

            return respondToInteraction(interaction, {
                content:
                    "Softban ban step succeeded, but Discord did not accept the immediate unban after retries. A failsafe unban has been scheduled for 2 minutes from now; check bot permissions if this repeats.",
            });
        }

        // The success path unbanned immediately and created no ActiveBan row of
        // its own, so there is nothing to clean up here. (Deleting by recipient
        // used to wipe unrelated active bans this user held in other guilds.)

        const modlogDelivered = Boolean(
            await SendModlog(createInfr.infractionId, interaction.guildId ?? null)
        );

        const summaryCard = buildModerationSummaryCard({
            title: "Softban Completed",
            fields: [
                {
                    label: "User",
                    value: `${selectedUser.username} (${selectedUser.id})`,
                },
                {
                    label: "Messages Removed",
                    value: `${pruneDays} day(s)`,
                },
                {
                    label: "Reason",
                    value: selectedReason ?? "`<No Reason Provided>`",
                },
                {
                    label: "Infraction ID",
                    value: createInfr.infractionId,
                },
            ],
        });

        return respondToInteraction(interaction, {
            embeds: [summaryCard],
            content: modlogDelivered
                ? null
                : "Softban succeeded, but the moderation log could not be delivered. Check the moderation log channel.",
        });
    }
}
