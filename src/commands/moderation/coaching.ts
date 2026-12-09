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
import { GuildMember, PermissionFlagsBits } from "discord.js";
import { Prisma } from "@/utils/prisma";
import { extractEvidenceOptions } from "@/utils/moderation/extractEvidenceOptions";
import {
    buildInterventionEmbed,
    buildSignatureSetupUrl,
    createIntervention,
    fetchModeratorSignature,
} from "@/services/ModerationInterventionService";
import { ModerationInterventionType } from "@/../generated/prisma";
import { canManageVinDevsStaff, getGuildById } from "@/services/GuildService";
import { SendModlog } from "@/services/InfractionService/Infractions/Manager";
import { requestModerationPreview } from "@/utils/moderation/requestModerationPreview";
import { resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";

const ensureProfile = async (discordId: string) => {
    return Prisma.userProfile.upsert({
        where: { discordId },
        update: {},
        create: { discordId },
    });
};

export default class extends Command {
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options
    ) {
        super(context, { ...options });
    }

    public override async registerApplicationCommands(
        registry: Command.Registry
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                builder
                    .setName("coaching")
                    .setDescription(
                        "Log a coaching note for a moderator (does not notify the user)."
                    )
                    .addUserOption((opt) =>
                        opt
                            .setName("user")
                            .setDescription("The user receiving coaching.")
                            .setRequired(true)
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("reason")
                            .setDescription("What was coached?")
                            .setRequired(true)
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("evidence-link")
                            .setDescription("Optional link to supporting evidence.")
                    )
                    .addAttachmentOption((opt) =>
                        opt
                            .setName("evidence-file")
                            .setDescription("Optional upload for supporting evidence.")
                    )
                    .addBooleanOption((opt) =>
                        opt
                            .setName("notify-user")
                            .setDescription(
                                "Whether to DM the coaching summary to the target."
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

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        const guildRecord = await getGuildById(interaction.guildId!);
        const managementRoleId = guildRecord?.managementRoleId;

        const member = interaction.member as GuildMember;
        const fallbackRoleId = Configuration.moderation?.coachingFallbackRoleId;

        const staffAccess = await resolveStaffAccessSnapshot(interaction.user.id, {
            guildId: interaction.guildId ?? null,
            memberRoleIds: member.roles.cache.map((role) => role.id),
        });
        const hasSeniorAccess =
            staffAccess.departments.some(
                (entry) =>
                    entry.rank === "department_leader" ||
                    entry.rank === "team_leader" ||
                    entry.rank === "management" ||
                    entry.rank === "senior"
            );
        const hasFallbackRole =
            fallbackRoleId && member.roles.cache.has(fallbackRoleId);
        const hasManagementRole =
            managementRoleId && member.roles.cache.has(managementRoleId);

        if (
            !hasSeniorAccess &&
            !hasFallbackRole &&
            !hasManagementRole
        ) {
            return respondToInteraction(interaction, {
                content:
                    "You need a native staff rank of Senior+ or the configured management/fallback role to log a coaching.",
            });
        }

        const selectedUser = interaction.options.getUser("user", true);
        const reason = interaction.options.getString("reason", true);
        const evidenceOptions = extractEvidenceOptions(interaction);
        // Default to NOT notifying so behaviour matches the command description
        // ("does not notify the user"); moderators can opt in via notify-user.
        const notifyUser =
            interaction.options.getBoolean("notify-user") ?? false;

        if (canManageVinDevsStaff(selectedUser.id)) {
            return respondToInteraction(interaction, {
                content: "Superusers cannot be moderated.",
            });
        }

        const signature = await fetchModeratorSignature(interaction.user.id);
        if (!signature) {
            const signatureUrl = buildSignatureSetupUrl(interaction.user.id);
            return respondToInteraction(interaction, {
                content: [
                    "You need to create your management signature before logging coaching.",
                    `Open: ${signatureUrl}`,
                ].join("\n"),
            });
        }

        const evidenceLinks = evidenceOptions.evidenceLinks ?? [];
        const evidenceAttachments = evidenceOptions.evidenceAttachments ?? [];

        const preview = await requestModerationPreview({
            interaction,
            actionLabel: "Log Coaching",
            targetUser: selectedUser,
            reason,
            evidenceLinks,
            evidenceAttachments,
            extraFields: [
                {
                    name: "Notify User",
                    value: notifyUser
                        ? "Yes, DM will be sent"
                        : "No, internal only",
                },
            ],
        });
        if (!preview.proceed) return;

        const subjectProfile = await ensureProfile(selectedUser.id);
        const authorProfile = await ensureProfile(interaction.user.id);

        const record = await createIntervention({
            type: ModerationInterventionType.COACHING,
            subjectId: selectedUser.id,
            authorId: interaction.user.id,
            managementSignerId: interaction.user.id,
            signatureId: signature.id,
            reason,
            evidenceLinks,
            evidenceAttachments,
            notifyUser,
        });

        const embedPayload = await buildInterventionEmbed({
            type: ModerationInterventionType.COACHING,
            subject: subjectProfile,
            author: authorProfile,
            reason,
            evidenceLinks,
            evidenceAttachments,
            signatureImageData: signature.imageData,
            signedByLabel: interaction.user.username,
        });

        if (embedPayload) {
            await SendModlog(embedPayload, interaction.guildId ?? null);
            if (notifyUser) {
                try {
                    await selectedUser.send({
                        embeds: [embedPayload.embed],
                        files: embedPayload.files,
                    });
                } catch (error) {
                    console.error("Failed to DM coaching notice:", error);
                }
            }
        }

        const summaryCard = buildModerationSummaryCard({
            title: "Coaching Logged",
            fields: [
                {
                    label: "User",
                    value: `${selectedUser.username} (${selectedUser.id})`,
                },
                {
                    label: "Reason",
                    value: reason,
                },
                {
                    label: "Reference",
                    value: record.id,
                },
                {
                    label: "User Notified",
                    value: notifyUser ? "Yes" : "No",
                },
            ],
        });

        return respondToInteraction(interaction, {
            embeds: [summaryCard],
            content: null,
        });
    }
}
