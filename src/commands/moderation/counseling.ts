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
                    .setName("counseling")
                    .setDescription(
                        "Log a counseling notice (notifies the user, requires evidence)."
                    )
                    .addUserOption((opt) =>
                        opt
                            .setName("user")
                            .setDescription("The user receiving counseling.")
                            .setRequired(true)
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("reason")
                            .setDescription("Reason for the counseling.")
                            .setRequired(true)
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("evidence-link")
                            .setDescription("Link to supporting evidence.")
                            .setRequired(false)
                    )
                    .addAttachmentOption((opt) =>
                        opt
                            .setName("evidence-file")
                            .setDescription("Upload supporting evidence.")
                            .setRequired(false)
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
        const hasManagementRole = managementRoleId
            ? member.roles.cache.has(managementRoleId)
            : false;
        const staffAccess = await resolveStaffAccessSnapshot(interaction.user.id, {
            guildId: interaction.guildId ?? null,
            memberRoleIds: member.roles.cache.map((role) => role.id),
        });
        const hasManagementRank = staffAccess.departments.some(
            (entry) =>
                entry.rank === "department_leader" ||
                entry.rank === "team_leader" ||
                entry.rank === "management" ||
                entry.rank === "senior"
        );

        if (!hasManagementRank && !hasManagementRole) {
            return respondToInteraction(interaction, {
                content: [
                    "You need a native staff rank of Senior+ or the configured management role to log a counseling.",
                    managementRoleId
                        ? null
                        : "Tip: configure a management role or promote the staff member in /staff.",
                ]
                    .filter(Boolean)
                    .join("\n"),
            });
        }

        const selectedUser = interaction.options.getUser("user", true);
        const reason = interaction.options.getString("reason", true);
        const evidenceOptions = extractEvidenceOptions(interaction);

        if (canManageVinDevsStaff(selectedUser.id)) {
            return respondToInteraction(interaction, {
                content: "Superusers cannot be moderated.",
            });
        }

        const hasEvidence =
            (evidenceOptions.evidenceLinks?.length ?? 0) > 0 ||
            (evidenceOptions.evidenceAttachments?.length ?? 0) > 0;
        if (!hasEvidence) {
            return respondToInteraction(interaction, {
                content: "Evidence is required for counselings (link or attachment).",
            });
        }

        const signature = await fetchModeratorSignature(interaction.user.id);
        if (!signature) {
            const signatureUrl = buildSignatureSetupUrl(interaction.user.id);
            return respondToInteraction(interaction, {
                content: [
                    "You need to create your management signature before logging counseling.",
                    `Open: ${signatureUrl}`,
                ].join("\n"),
            });
        }

        const evidenceLinks = evidenceOptions.evidenceLinks ?? [];
        const evidenceAttachments = evidenceOptions.evidenceAttachments ?? [];

        const preview = await requestModerationPreview({
            interaction,
            actionLabel: "Log Counseling",
            targetUser: selectedUser,
            reason,
            evidenceLinks,
            evidenceAttachments,
            extraFields: [
                { name: "Notify User", value: "Yes, DM will be sent" },
            ],
        });
        if (!preview.proceed) return;

        const subjectProfile = await ensureProfile(selectedUser.id);
        const authorProfile = await ensureProfile(interaction.user.id);

        const record = await createIntervention({
            type: ModerationInterventionType.COUNSELING,
            subjectId: selectedUser.id,
            authorId: interaction.user.id,
            managementSignerId: interaction.user.id,
            signatureId: signature.id,
            reason,
            evidenceLinks,
            evidenceAttachments,
            notifyUser: true,
        });

        const embedPayload = await buildInterventionEmbed({
            type: ModerationInterventionType.COUNSELING,
            subject: subjectProfile,
            author: authorProfile,
            reason,
            evidenceLinks,
            evidenceAttachments,
            signatureImageData: signature.imageData,
            signedByLabel: interaction.user.username,
            attachSignature: true,
        });

        if (embedPayload) {
            await SendModlog(embedPayload, interaction.guildId ?? null);
            try {
                await selectedUser.send({
                    embeds: [embedPayload.embed],
                    files: embedPayload.files,
                });
            } catch (error) {
                console.error("Failed to DM counseling notice:", error);
            }
        }

        const summaryCard = buildModerationSummaryCard({
            title: "Counseling Logged",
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
            ],
        });

        return respondToInteraction(interaction, {
            embeds: [summaryCard],
            content: null,
        });
    }
}
