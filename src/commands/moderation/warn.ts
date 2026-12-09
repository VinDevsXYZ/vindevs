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
    isDiscordUnknownMemberError,
    validateModerationAction,
} from "@/utils/moderation/commandSafety";
import { isProductionGuild } from "@/utils/moderation/guildScope";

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
                    .setName("warn")
                    .setDescription("Warn a user.")
                    .addUserOption((opt) =>
                        opt
                            .setName("user")
                            .setDescription("The user to warn.")
                            .setRequired(true)
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("reason")
                            .setDescription("The reason of the warn.")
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
                        PermissionFlagsBits.ManageMessages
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
            action: "warn",
            target: userMember,
        });
        if (!safety.ok) {
            return respondToInteraction(interaction, {
                content: safety.reason,
            });
        }

        const preview = await requestModerationPreview({
            interaction,
            actionLabel: "Warn User",
            targetUser: selectedUser,
            reason: selectedReason,
            evidenceLinks: evidenceOptions.evidenceLinks,
            evidenceAttachments: evidenceOptions.evidenceAttachments,
        });
        if (!preview.proceed) return;

        // Create Infraction
        const newInfraction = await CreateInfraction({
            infractionType: "WARN",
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

        // Send Modlog
        const modlogDelivered = Boolean(
            await SendModlog(newInfraction.infractionId, interaction.guildId ?? null)
        );

        // Send Infraction Message
        try {
            const dmEmbed = await InfractionMessage(newInfraction.infractionId);
            if (dmEmbed) {
                await selectedUser.send({
                    embeds: [dmEmbed],
                    components: [
                        buildInfractionAppealRow(newInfraction.infractionId),
                    ],
                });
            } else {
                await selectedUser.send(
                    [
                        "You have been warned.",
                        `Reason: ${selectedReason ?? "`<No Reason Provided>`"}`,
                        `Infraction ID: ${newInfraction.infractionId}`,
                    ].join("\n")
                );
            }
        } catch (e) {
            console.error("Failed to send infraction messages: " + e);
        }

        const summaryCard = buildModerationSummaryCard({
            title: "Warning Delivered",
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
                : "Warning was recorded, but the moderation log could not be delivered. Check the moderation log channel.",
        });
    }
}
