import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder,
    TextInputBuilder,
    TextInputStyle,
} from "discord.js";
import {
    getTriggerDefinitionsForTarget,
    listBotGiveawayTargets,
    listWebsiteGiveawayTargets,
    resolveTriggerLabel,
    resolveTargetLabel,
    type PendingEngagementGiveawaySession,
} from "@/services/EngagementGiveawayService";

const PAGE_SIZE = 10;

const truncate = (value: string, limit = 100) =>
    value.length > limit ? `${value.slice(0, limit - 1)}…` : value;

const formatSummary = (session: PendingEngagementGiveawaySession) => {
    const sourceLabel =
        session.source === "BOT"
            ? "Bot"
            : session.source === "WEBSITE"
              ? "Website"
              : "Not selected";
    const targetLabel =
        session.source && session.targetKey
            ? resolveTargetLabel(session.source, session.targetKey) ?? "Not selected"
            : "Not selected";
    const triggerLabel =
        session.source && session.targetKey && session.triggerKey
            ? resolveTriggerLabel(
                  session.source,
                  session.targetKey,
                  session.triggerKey
              ) ?? "Not selected"
            : "Not selected";
    const dmLabel =
        typeof session.dmWinners === "boolean"
            ? session.dmWinners
                ? "Yes"
                : "No"
            : "Not selected";

    return [
        "Engagement giveaway builder",
        `Source: ${sourceLabel}`,
        `Target: ${targetLabel}`,
        `Trigger: ${triggerLabel}`,
        `DM winners: ${dmLabel}`,
    ].join("\n");
};

export const buildGiveawaySourcePrompt = (
    session: PendingEngagementGiveawaySession
) => ({
    content: [formatSummary(session), "", "Choose where entries should come from."].join(
        "\n"
    ),
    components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(`SUPERUSER_GIVEAWAY_SOURCE:${session.id}:BOT`)
                .setLabel("Bot")
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId(`SUPERUSER_GIVEAWAY_SOURCE:${session.id}:WEBSITE`)
                .setLabel("Website")
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(`SUPERUSER_GIVEAWAY_CANCEL:${session.id}`)
                .setLabel("Cancel")
                .setStyle(ButtonStyle.Danger)
        ),
    ],
});

export const buildGiveawayTargetPrompt = (
    session: PendingEngagementGiveawaySession
) => {
    const targets =
        session.source === "BOT"
            ? listBotGiveawayTargets()
            : listWebsiteGiveawayTargets().map((entry) => ({
                  key: entry.key,
                  label: entry.label,
                  description: entry.description,
              }));
    const totalPages = Math.max(1, Math.ceil(targets.length / PAGE_SIZE));
    const page = Math.min(Math.max(0, session.page || 0), totalPages - 1);
    const start = page * PAGE_SIZE;
    const pageItems = targets.slice(start, start + PAGE_SIZE);
    const hasPrevious = page > 0;
    const hasNext = start + PAGE_SIZE < targets.length;

    if (!pageItems.length) {
        return {
            content: [
                formatSummary(session),
                "",
                "No eligible targets are available for this source yet.",
            ].join("\n"),
            components: [
                new ActionRowBuilder<ButtonBuilder>().addComponents(
                    new ButtonBuilder()
                        .setCustomId(`SUPERUSER_GIVEAWAY_BACK:${session.id}:source`)
                        .setLabel("Back")
                        .setStyle(ButtonStyle.Secondary),
                    new ButtonBuilder()
                        .setCustomId(`SUPERUSER_GIVEAWAY_CANCEL:${session.id}`)
                        .setLabel("Cancel")
                        .setStyle(ButtonStyle.Danger)
                ),
            ],
        };
    }

    const select = new StringSelectMenuBuilder()
        .setCustomId(`SUPERUSER_GIVEAWAY_TARGET:${session.id}:${page}`)
        .setPlaceholder(
            session.source === "BOT"
                ? "Choose a bot command"
                : "Choose a website action"
        )
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(
            pageItems.map((entry) =>
                new StringSelectMenuOptionBuilder()
                    .setLabel(truncate(entry.label))
                    .setDescription(truncate(entry.description))
                    .setValue(entry.key)
            )
        );

    return {
        content: [
            formatSummary(session),
            "",
            session.source === "BOT"
                ? "Choose the command that should grant entries."
                : "Choose the website action that should grant entries.",
            `Page ${page + 1} of ${totalPages}`,
        ].join("\n"),
        components: [
            new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select),
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(`SUPERUSER_GIVEAWAY_PAGE:${session.id}:prev`)
                    .setLabel("Previous")
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(!hasPrevious),
                new ButtonBuilder()
                    .setCustomId(`SUPERUSER_GIVEAWAY_PAGE:${session.id}:next`)
                    .setLabel("Next")
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(!hasNext),
                new ButtonBuilder()
                    .setCustomId(`SUPERUSER_GIVEAWAY_BACK:${session.id}:source`)
                    .setLabel("Back")
                    .setStyle(ButtonStyle.Secondary),
                new ButtonBuilder()
                    .setCustomId(`SUPERUSER_GIVEAWAY_CANCEL:${session.id}`)
                    .setLabel("Cancel")
                    .setStyle(ButtonStyle.Danger)
            ),
        ],
    };
};

export const buildGiveawayTriggerPrompt = (
    session: PendingEngagementGiveawaySession
) => {
    if (!session.source || !session.targetKey) {
        throw new Error("Source and target must be selected before trigger selection.");
    }

    const triggers = getTriggerDefinitionsForTarget(
        session.source,
        session.targetKey
    );
    const select = new StringSelectMenuBuilder()
        .setCustomId(`SUPERUSER_GIVEAWAY_TRIGGER:${session.id}`)
        .setPlaceholder("Choose when an entry is granted")
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(
            triggers.map((entry) =>
                new StringSelectMenuOptionBuilder()
                    .setLabel(truncate(entry.label))
                    .setDescription(truncate(entry.description))
                    .setValue(entry.key)
            )
        );

    return {
        content: [
            formatSummary(session),
            "",
            "Choose the trigger that should add an entry.",
        ].join("\n"),
        components: [
            new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select),
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(`SUPERUSER_GIVEAWAY_BACK:${session.id}:target`)
                    .setLabel("Back")
                    .setStyle(ButtonStyle.Secondary),
                new ButtonBuilder()
                    .setCustomId(`SUPERUSER_GIVEAWAY_CANCEL:${session.id}`)
                    .setLabel("Cancel")
                    .setStyle(ButtonStyle.Danger)
            ),
        ],
    };
};

export const buildGiveawayDmPrompt = (
    session: PendingEngagementGiveawaySession
) => ({
    content: [
        formatSummary(session),
        "",
        "Should winners receive a direct message?",
    ].join("\n"),
    components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(`SUPERUSER_GIVEAWAY_DM:${session.id}:yes`)
                .setLabel("DM Winners: Yes")
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId(`SUPERUSER_GIVEAWAY_DM:${session.id}:no`)
                .setLabel("DM Winners: No")
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(`SUPERUSER_GIVEAWAY_BACK:${session.id}:trigger`)
                .setLabel("Back")
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(`SUPERUSER_GIVEAWAY_CANCEL:${session.id}`)
                .setLabel("Cancel")
                .setStyle(ButtonStyle.Danger)
        ),
    ],
});

export const buildGiveawayConfigPrompt = (
    session: PendingEngagementGiveawaySession
) => ({
    content: [
        formatSummary(session),
        "",
        "Open the config form to set the duration, winners, message, and optional announcement channel.",
    ].join("\n"),
    components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(`SUPERUSER_GIVEAWAY_CONFIG:${session.id}`)
                .setLabel("Open Config Form")
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId(`SUPERUSER_GIVEAWAY_BACK:${session.id}:dm`)
                .setLabel("Back")
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(`SUPERUSER_GIVEAWAY_CANCEL:${session.id}`)
                .setLabel("Cancel")
                .setStyle(ButtonStyle.Danger)
        ),
    ],
});

export const buildGiveawayConfigModal = (
    session: PendingEngagementGiveawaySession
) => {
    const modal = new ModalBuilder()
        .setCustomId(`SUPERUSER_GIVEAWAY_MODAL:${session.id}`)
        .setTitle("Configure Engagement Giveaway");

    const titleInput = new TextInputBuilder()
        .setCustomId("title")
        .setLabel("Giveaway title")
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(100)
        .setPlaceholder("Discover /link and win Nitro");

    const expiresInput = new TextInputBuilder()
        .setCustomId("expires_at")
        .setLabel("Valid until")
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setPlaceholder("7d or 2026-03-10 18:00");

    const winnersInput = new TextInputBuilder()
        .setCustomId("winners_count")
        .setLabel("Amount of winners")
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setPlaceholder("1");

    const winnerMessageInput = new TextInputBuilder()
        .setCustomId("winner_message")
        .setLabel("Message upon winning")
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(1000)
        .setPlaceholder("You unlocked the reward for taking part in this activity.");

    const announceChannelInput = new TextInputBuilder()
        .setCustomId("announce_channel_id")
        .setLabel("Announcement channel ID (optional)")
        .setStyle(TextInputStyle.Short)
        .setRequired(false)
        .setPlaceholder("123456789012345678");

    modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(titleInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(expiresInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(winnersInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(winnerMessageInput),
        new ActionRowBuilder<TextInputBuilder>().addComponents(announceChannelInput)
    );

    return modal;
};
