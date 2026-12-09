/* Configs */
import Configuration from "@/Configuration";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";

// Dependencies
import { Command } from "@sapphire/framework";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    GuildMember,
    PermissionFlagsBits,
} from "discord.js";
import { extractEvidenceOptions } from "@/utils/moderation/extractEvidenceOptions";
import { canManageBanlogs } from "@/services/BanlogService/access";
import {
    buildBanlogEmbed,
    normalizeBanlogInput,
    splitIdentifierList,
    splitInvestigationList,
    storePendingBanlog,
    type BanlogCreateInput,
} from "@/services/BanlogService";

const buildBanlogInput = (
    interaction: Command.ChatInputCommandInteraction,
): BanlogCreateInput | null => {
    const suspectUser = interaction.options.getUser("user", false);
    const targetId =
        suspectUser?.id ??
        interaction.options.getString("target-id", false)?.trim() ??
        "";
    const reason = interaction.options.getString("reason", false)?.trim() ?? "";
    if (!targetId || !reason) return null;

    const evidenceOptions = extractEvidenceOptions(interaction);
    const extraEvidence = splitInvestigationList(
        interaction.options.getString("evidence-links", false),
    );
    const robloxId = interaction.options.getString("roblox-id", false);
    const username = interaction.options.getString("username", false);
    const victimId = interaction.options.getString("victim-id", false);
    const relatedCases = interaction.options.getString("related-cases", false);

    return {
        targetId,
        reason,
        createdById: interaction.user.id,
        guildId:
            interaction.options.getString("guild-id", false) ??
            interaction.guildId,
        infractionId: interaction.options.getString("infraction-id", false),
        suspectDiscordIds: suspectUser
            ? [suspectUser.id]
            : splitIdentifierList(targetId).filter((value) =>
                  /^\d{12,24}$/.test(value),
              ),
        suspectRobloxIds: splitIdentifierList(robloxId),
        suspectUsernames: splitInvestigationList(username),
        victimDiscordIds: splitIdentifierList(victimId),
        relatedCaseIds: splitIdentifierList(relatedCases),
        evidenceLinks: [
            ...(evidenceOptions.evidenceLinks ?? []),
            ...extraEvidence.filter((value) => /^https?:\/\//i.test(value)),
        ],
        evidenceAttachments: [
            ...(evidenceOptions.evidenceAttachments ?? []),
            ...extraEvidence.filter((value) => !/^https?:\/\//i.test(value)),
        ],
        classification: interaction.options.getString("scam-type", false),
        platforms: splitInvestigationList(
            interaction.options.getString("platforms", false),
        ),
        amountLost: interaction.options.getString("amount-lost", false),
        status: interaction.options.getString("status", false),
        severity: interaction.options.getString("severity", false),
        evidenceQuality: interaction.options.getString(
            "evidence-quality",
            false,
        ),
        actionsTaken: splitInvestigationList(
            interaction.options.getString("action-taken", false),
        ),
        nextSteps: splitInvestigationList(
            interaction.options.getString("next-step", false),
        ),
        caseNotes: interaction.options.getString("notes", false),
    };
};

export default class extends Command {
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options,
    ) {
        super(context, { ...options });
    }

    public override async registerApplicationCommands(
        registry: Command.Registry,
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                builder
                    .setName("banlog")
                    .setDescription(
                        "Create or open a scam investigation banlog.",
                    )
                    .addUserOption((opt) =>
                        opt
                            .setName("user")
                            .setDescription("Primary suspect Discord user."),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("target-id")
                            .setDescription(
                                "Primary suspect Discord ID if the user is not in-server.",
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("reason")
                            .setDescription(
                                "Investigation summary and scam allegation.",
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("severity")
                            .setDescription("Investigation severity.")
                            .addChoices(
                                { name: "Low", value: "LOW" },
                                { name: "Medium", value: "MEDIUM" },
                                { name: "High", value: "HIGH" },
                                { name: "Critical", value: "CRITICAL" },
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("status")
                            .setDescription("Current case status.")
                            .addChoices(
                                { name: "Under review", value: "UNDER_REVIEW" },
                                { name: "Confirmed", value: "CONFIRMED" },
                                { name: "Escalated", value: "ESCALATED" },
                                { name: "Cleared", value: "CLEARED" },
                                { name: "Watchlist", value: "WATCHLIST" },
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("evidence-quality")
                            .setDescription(
                                "How strong the current evidence is.",
                            )
                            .addChoices(
                                { name: "None", value: "NONE" },
                                { name: "Unverified", value: "UNVERIFIED" },
                                { name: "Partial", value: "PARTIAL" },
                                { name: "Strong", value: "STRONG" },
                                { name: "Forensic", value: "FORENSIC" },
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("scam-type")
                            .setDescription(
                                "Classification, such as impersonation scam or chargeback.",
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("amount-lost")
                            .setDescription(
                                "Estimated loss, such as 2,500 Robux or $30.",
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("platforms")
                            .setDescription(
                                "Comma-separated platforms involved.",
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("roblox-id")
                            .setDescription(
                                "Known Roblox ID(s) for the suspect.",
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("username")
                            .setDescription(
                                "Known aliases or usernames for the suspect.",
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("victim-id")
                            .setDescription(
                                "Victim Discord ID(s), separated by spaces or commas.",
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("infraction-id")
                            .setDescription("Linked moderation infraction ID."),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("related-cases")
                            .setDescription(
                                "Related banlog, workspace, ticket, or scamlog IDs.",
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("action-taken")
                            .setDescription(
                                "Actions already taken, separated by commas.",
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("next-step")
                            .setDescription(
                                "Next investigation steps, separated by commas.",
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("evidence-link")
                            .setDescription(
                                "Primary supporting evidence link.",
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("evidence-links")
                            .setDescription(
                                "More evidence links, separated by commas or new lines.",
                            ),
                    )
                    .addAttachmentOption((opt) =>
                        opt
                            .setName("evidence-file")
                            .setDescription(
                                "Upload a supporting evidence attachment.",
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("guild-id")
                            .setDescription(
                                "Guild ID used to route the scamlog publication.",
                            ),
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("notes")
                            .setDescription(
                                "Private handling notes for the case record.",
                            ),
                    )
                    .setDefaultMemberPermissions(
                        PermissionFlagsBits.ManageMessages,
                    ),
            {
                includeWebsiteGuilds: true,
                additionalGuildIds: [Configuration.discordApp.servers.main],
            },
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction,
    ) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        // Banlog is a scam-investigation tool: gate to scam investigators (+ admins
        // and superusers), NOT superuser-only and NOT any moderator with
        // ManageMessages.
        const memberRoleIds =
            interaction.member instanceof GuildMember
                ? [...interaction.member.roles.cache.keys()]
                : Array.isArray((interaction.member as { roles?: unknown })?.roles)
                  ? ((interaction.member as { roles: string[] }).roles)
                  : [];
        if (
            !(await canManageBanlogs(interaction.user.id, {
                guildId: interaction.guildId,
                memberRoleIds,
            }))
        ) {
            return respondToInteraction(interaction, {
                content:
                    "You do not have permission to use the banlog system. This tool is for scam investigators.",
            });
        }

        const input = buildBanlogInput(interaction);

        if (input) {
            const normalized = await normalizeBanlogInput(input);
            const pendingId = storePendingBanlog(input);
            const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(`banlog_confirm:${pendingId}`)
                    .setLabel("Create Investigation")
                    .setStyle(ButtonStyle.Danger),
                new ButtonBuilder()
                    .setCustomId(`banlog_cancel:${pendingId}`)
                    .setLabel("Cancel")
                    .setStyle(ButtonStyle.Secondary),
            );

            return respondToInteraction(interaction, {
                content: "Review this scam investigation before publishing.",
                embeds: [buildBanlogEmbed(normalized)],
                components: [row],
            });
        }

        const hero = new EmbedBuilder()
            .setTitle("Scam Investigation Banlog")
            .setDescription(
                [
                    "Create a structured banlog with suspects, victims, evidence strength, risk scoring, linked infractions, actions taken, next steps, and scamlog publication.",
                    "",
                    "Provide `user` or `target-id` plus `reason` to build a direct preview, or open the case intake form below.",
                ].join("\n"),
            )
            .setColor(0xf97316);

        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId("BANLOG_OPEN_MODAL")
                .setLabel("Open Banlog Form")
                .setStyle(ButtonStyle.Primary),
        );

        return respondToInteraction(interaction, {
            embeds: [hero],
            components: [row],
        });
    }
}
