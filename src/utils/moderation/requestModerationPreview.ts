import Colours from "@/utils/Colours";
import { findPotentialAltAccounts } from "@/services/ProfileService/functions/AltsManager";
import { buildEvidenceLines } from "@/services/InfractionService/utils/evidence";
import { respondToInteraction } from "@/utils/interactionResponses";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChatInputCommandInteraction,
    EmbedBuilder,
    MessageFlags,
    StringSelectMenuBuilder,
    User,
} from "discord.js";
import crypto from "crypto";
import {
    formatDuration,
    parseModerationDuration,
} from "@/utils/moderation/duration";

export const DEFAULT_DURATION_PRESETS = [
    "15m",
    "1h",
    "12h",
    "1d",
    "3d",
    "7d",
    "30d",
    "perm",
] as const;

type ModerationPreviewOptions = {
    interaction: ChatInputCommandInteraction;
    actionLabel: string;
    targetUser: User;
    reason?: string | null;
    durationLabel?: string | null;
    durationPresets?: readonly string[];
    evidenceLinks?: string[];
    evidenceAttachments?: string[];
    extraFields?: { name: string; value: string }[];
};

type ModerationPreviewResult =
    | {
          proceed: true;
          selectedDuration?: string | null;
      }
    | { proceed: false };

const formatDurationLabel = (value?: string | null) => {
    if (!value) return "Select a duration below.";
    const normalized = value.toLowerCase();
    if (normalized === "perm" || normalized === "permanent") {
        return "Permanent";
    }

    try {
        const parsed = parseModerationDuration(value, {
            allowPermanent: true,
            minMs: 1,
        });
        return formatDuration(parsed.durationMs, parsed.permanent);
    } catch (error) {
        return value;
    }
};

export const requestModerationPreview = async (
    options: ModerationPreviewOptions
): Promise<ModerationPreviewResult> => {
    const uniqueId = crypto.randomBytes(4).toString("hex");
    const confirmId = `MOD_PREVIEW_CONFIRM_${uniqueId}`;
    const cancelId = `MOD_PREVIEW_CANCEL_${uniqueId}`;
    const copyId = `MOD_PREVIEW_COPY_${uniqueId}`;
    const durationId = `MOD_PREVIEW_DURATION_${uniqueId}`;
    const durationPresets = options.durationPresets ?? [];

    const [altResult] = await Promise.all([
        findPotentialAltAccounts(options.targetUser.id).catch(() => null),
    ]);

    const altSummary =
        altResult && altResult.matchDetails.length
            ? altResult.matchDetails
                  .slice(0, 4)
                  .map(
                      (match) =>
                          `- <@${match.suspectDiscordId}> (${match.suspectDiscordId}), ${match.riskLevel} (${Math.round(match.confidenceScore)}%)`
                  )
                  .join("\n")
            : "No linked alts found.";

    const evidenceLines = buildEvidenceLines({
        evidenceLinks: options.evidenceLinks ?? [],
        evidenceAttachments: options.evidenceAttachments ?? [],
    } as any);

    const buildEmbed = (durationLabel?: string | null) => {
        const embedFields: {
            name: string;
            value: string;
            inline?: boolean;
        }[] = [
            {
                name: "Reason",
                value: options.reason ?? "`<No Reason Provided>`",
                inline: false,
            },
            durationPresets.length
                ? {
                      name: "Duration",
                      value: formatDurationLabel(durationLabel),
                      inline: false,
                  }
                : null,
            {
                name: "Potential Alts",
                value: altSummary,
                inline: false,
            },
            evidenceLines.length
                ? {
                      name: "Evidence",
                      value: evidenceLines.join("\n"),
                      inline: false,
                  }
                : null,
            ...(options.extraFields ?? []),
        ].filter(
            (field): field is { name: string; value: string; inline?: boolean } =>
                Boolean(field)
        );

        return new EmbedBuilder()
            .setColor(Colours.Discord.Blurple)
            .setTitle(options.actionLabel)
            .setDescription(
                [
                    "Review the details below and confirm to proceed.",
                    `Target: <@${options.targetUser.id}>`,
                    `User ID: ${options.targetUser.id}`,
                ].join("\n")
            )
            .addFields(embedFields);
    };

    const buildComponents = (durationLabel?: string | null) => {
        const rows: Array<
            | ActionRowBuilder<StringSelectMenuBuilder>
            | ActionRowBuilder<ButtonBuilder>
        > = [];

        if (durationPresets.length) {
            const select = new StringSelectMenuBuilder()
                .setCustomId(durationId)
                .setPlaceholder("Select a duration")
                .setMinValues(1)
                .setMaxValues(1)
                .addOptions(
                    durationPresets.map((value) => ({
                        label: formatDurationLabel(value),
                        value,
                        default: durationLabel
                            ? value.toLowerCase() ===
                              durationLabel.toLowerCase()
                            : false,
                    }))
                );
            rows.push(
                new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
                    select
                )
            );
        }

        rows.push(
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(confirmId)
                    .setLabel("Confirm")
                    .setStyle(ButtonStyle.Success),
                new ButtonBuilder()
                    .setCustomId(cancelId)
                    .setLabel("Cancel")
                    .setStyle(ButtonStyle.Secondary),
                new ButtonBuilder()
                    .setCustomId(copyId)
                    .setLabel("Copy User ID")
                    .setStyle(ButtonStyle.Secondary)
            )
        );

        return rows;
    };

    await respondToInteraction(options.interaction, {
        content: "Moderation Preview: Confirm before applying.",
        embeds: [buildEmbed(options.durationLabel)],
        components: buildComponents(options.durationLabel),
    });

    const replyMessage = await options.interaction.fetchReply();

    return await new Promise<ModerationPreviewResult>((resolve) => {
        let resolved = false;
        let currentDuration = options.durationLabel ?? null;

        const collector = replyMessage.createMessageComponentCollector({
            time: 30_000,
            filter: (component) => {
                if (component.user.id !== options.interaction.user.id) {
                    void component
                        .reply({
                            content: "Only the command invoker can use these controls.",
                            flags: MessageFlags.Ephemeral,
                        })
                        .catch(() => null);
                    return false;
                }

                return [
                    confirmId,
                    cancelId,
                    copyId,
                    durationId,
                ].includes(component.customId);
            },
        });

        collector.on("collect", async (component) => {
            if (component.customId === copyId) {
                await component.reply({
                    content: `User ID: \`${options.targetUser.id}\``,
                    flags: MessageFlags.Ephemeral,
                });
                return;
            }

            if (
                component.customId === durationId &&
                component.isStringSelectMenu()
            ) {
                currentDuration = component.values[0];
                await component.update({
                    embeds: [buildEmbed(currentDuration)],
                    components: buildComponents(currentDuration),
                });
                return;
            }

            if (component.customId === confirmId) {
                resolved = true;
                collector.stop("confirmed");
                // Resolve BEFORE the UI update so a failed component.update (e.g.
                // an expired button token) can never leave the command hanging
                // forever on an unresolved promise.
                resolve({
                    proceed: true,
                    selectedDuration: currentDuration,
                });
                await component
                    .update({
                        content: "Action confirmed. Applying now...",
                        embeds: [buildEmbed(currentDuration)],
                        components: [],
                    })
                    .catch(() => null);
                return;
            }

            if (component.customId === cancelId) {
                resolved = true;
                collector.stop("cancelled");
                resolve({ proceed: false });
                await component
                    .update({
                        content: "Action cancelled. No changes were made.",
                        embeds: [],
                        components: [],
                    })
                    .catch(() => null);
                return;
            }
        });

        collector.on("end", async () => {
            if (resolved) return;
            await options.interaction
                .editReply({
                    content: "Confirmation timed out. No action was taken.",
                    embeds: [],
                    components: [],
                })
                .catch(() => null);
            return resolve({ proceed: false });
        });
    });
};
