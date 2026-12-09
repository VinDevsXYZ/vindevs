import { Command } from "@sapphire/framework";
import {
    PermissionFlagsBits,
    type ChatInputCommandInteraction,
} from "discord.js";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import {
    EVENT_TYPE_OTHER,
    createPromotionEvent,
    normalizeAlphaNumeric,
    resolveSchedule,
    type PromotionScope,
} from "@/services/PromotionService";
import { getChannelDirectory } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";

const scopeMap: Record<string, PromotionScope> = {
    local: "LOCAL",
    global: "GLOBAL",
    limit_to: "LIMITED",
};

const eventTypeMap: Record<string, string> = {
    game_jam: "Game Jam",
    gamenight: "Gamenight",
    promotional: "Promotional",
    other: EVENT_TYPE_OTHER,
};

const formatTimestamp = (date: Date) => {
    const unix = Math.floor(date.getTime() / 1000);
    return `<t:${unix}:F>`;
};

const formatSchedule = (startAt: Date, endAt: Date | null) => {
    const parts = [`Starts: ${formatTimestamp(startAt)}`];
    if (endAt) parts.push(`Ends: ${formatTimestamp(endAt)}`);
    return parts.join("\n");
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
                    .setName("event")
                    .setDescription("Create an event announcement.")
                    .setDefaultMemberPermissions(
                        PermissionFlagsBits.ManageChannels
                    )
                    .addStringOption((option) =>
                        option
                            .setName("scope")
                            .setDescription("Where should this be announced?")
                            .setRequired(true)
                            .addChoices(
                                { name: "Local (this server)", value: "local" },
                                { name: "Global (all servers)", value: "global" },
                                { name: "Limit to member count", value: "limit_to" }
                            )
                    )
                    .addStringOption((option) =>
                        option
                            .setName("event_title")
                            .setDescription("Event title (letters/numbers)")
                            .setRequired(true)
                    )
                    .addStringOption((option) =>
                        option
                            .setName("event_type")
                            .setDescription("Event category")
                            .setRequired(true)
                            .addChoices(
                                { name: "Game Jam", value: "game_jam" },
                                { name: "Gamenight", value: "gamenight" },
                                { name: "Promotional", value: "promotional" },
                                { name: "Other", value: "other" }
                            )
                    )
                    .addStringOption((option) =>
                        option
                            .setName("to_be_given")
                            .setDescription("Prize (letters/numbers)")
                            .setRequired(true)
                    )
                    .addIntegerOption((option) =>
                        option
                            .setName("amount_of_winners")
                            .setDescription("Number of winners")
                            .setRequired(true)
                            .setMinValue(1)
                    )
                    .addStringOption((option) =>
                        option
                            .setName("event_type_custom")
                            .setDescription("Custom type if you chose Other")
                    )
                    .addBooleanOption((option) =>
                        option
                            .setName("split_among_winners")
                            .setDescription("Split the prize among winners?")
                    )
                    .addStringOption((option) =>
                        option
                            .setName("date_of_start")
                            .setDescription("Start date (DD/MM/YYYY)")
                    )
                    .addStringOption((option) =>
                        option
                            .setName("date_of_end")
                            .setDescription("End date (DD/MM/YYYY)")
                    )
                    .addStringOption((option) =>
                        option
                            .setName("duration")
                            .setDescription("Duration (ex: 3h, 2d, 1w)")
                    )
                    .addIntegerOption((option) =>
                        option
                            .setName("limit_to")
                            .setDescription("Minimum member count (for limit scope)")
                            .setMinValue(1)
                    )
                    .addAttachmentOption((option) =>
                        option
                            .setName("thumbnail")
                            .setDescription("Thumbnail image")
                    ),
            { includeWebsiteGuilds: true }
        );
    }

    public async chatInputRun(interaction: ChatInputCommandInteraction) {
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        if (!interaction.guildId) {
            await respondToInteraction(interaction, {
                content: "This command can only be used inside a server.",
            });
            return;
        }

        const memberRoles =
            interaction.member && "roles" in interaction.member
                ? Array.isArray(interaction.member.roles)
                    ? interaction.member.roles
                    : interaction.member.roles.cache.map((role) => role.id)
                : [];
        const access = await resolveStaffAccessSnapshot(interaction.user.id, {
            guildId: interaction.guildId,
            memberRoleIds: memberRoles,
        });
        const canAccessActivities =
            hasDepartment(access, "community_representatives") ||
            hasDepartment(access, "administration");
        if (!canAccessActivities) {
            await respondToInteraction(interaction, {
                content:
                    "Only Community Representatives or Administration staff can use this command.",
            });
            return;
        }

        const scopeValue = interaction.options.getString("scope", true);
        const scope = scopeMap[scopeValue];
        if (!scope) {
            await respondToInteraction(interaction, {
                content: "Invalid scope option.",
            });
            return;
        }

        const channelDirectory = await getChannelDirectory(interaction.guildId);
        const announcementChannelId =
            channelDirectory.activitiesAnnouncements ?? null;
        if (!announcementChannelId) {
            await respondToInteraction(interaction, {
                content:
                    "Set an Activities announcements channel in Staff Setup before posting.",
            });
            return;
        }

        const titleRaw = interaction.options.getString("event_title", true);
        const title = normalizeAlphaNumeric(titleRaw);
        if (!title) {
            await respondToInteraction(interaction, {
                content: "Event title must be letters, numbers, spaces, or dashes.",
            });
            return;
        }

        const eventTypeChoice = interaction.options.getString("event_type", true);
        const eventTypeLabel = eventTypeMap[eventTypeChoice];
        if (!eventTypeLabel) {
            await respondToInteraction(interaction, {
                content: "Invalid event type.",
            });
            return;
        }

        let eventType = eventTypeLabel;
        let requiresApproval = false;
        if (eventTypeLabel === EVENT_TYPE_OTHER) {
            const customRaw =
                interaction.options.getString("event_type_custom") ?? "";
            const custom = normalizeAlphaNumeric(customRaw);
            if (!custom) {
                await respondToInteraction(interaction, {
                    content:
                        "Custom event type must be letters, numbers, spaces, or dashes.",
                });
                return;
            }
            eventType = custom;
            requiresApproval = true;
        }

        const prizeRaw = interaction.options.getString("to_be_given", true);
        const prize = normalizeAlphaNumeric(prizeRaw);
        if (!prize) {
            await respondToInteraction(interaction, {
                content: "Prize must be letters, numbers, spaces, or dashes.",
            });
            return;
        }

        const winnersCount =
            interaction.options.getInteger("amount_of_winners", true);
        const splitWinners =
            interaction.options.getBoolean("split_among_winners") ?? false;

        const schedule = resolveSchedule({
            startDate: interaction.options.getString("date_of_start"),
            endDate: interaction.options.getString("date_of_end"),
            duration: interaction.options.getString("duration"),
        });
        if ("error" in schedule) {
            await respondToInteraction(interaction, {
                content: schedule.error,
            });
            return;
        }

        const minMembers =
            scope === "LIMITED"
                ? interaction.options.getInteger("limit_to") ?? null
                : null;
        if (scope === "LIMITED" && !minMembers) {
            await respondToInteraction(interaction, {
                content: "Limit scope needs a minimum member count.",
            });
            return;
        }

        const thumbnail = interaction.options.getAttachment("thumbnail");

        const eventRecord = await createPromotionEvent({
            title,
            eventType,
            prize,
            winnersCount,
            splitWinners,
            startAt: schedule.startAt,
            endAt: schedule.endAt ?? null,
            scope,
            minMembers,
            hostGuildId: interaction.guildId,
            hostChannelId: announcementChannelId,
            createdBy: interaction.user.id,
            requiresApproval,
            thumbnailUrl: thumbnail?.url ?? null,
        });

        const statusLine = requiresApproval
            ? "Submitted for approval."
            : "Event created.";

        await respondToInteraction(interaction, {
            content: [
                `${statusLine} **${eventRecord.title}**`,
                `Type: ${eventRecord.eventType}`,
                `Scope: ${scope}`,
                `Channel: <#${announcementChannelId}>`,
                "Enrollment button is enabled on the announcement.",
                formatSchedule(eventRecord.startAt ?? new Date(), eventRecord.endAt ?? null),
            ].join("\n"),
        });
    }
}
