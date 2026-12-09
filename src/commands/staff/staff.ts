import Colours from "@utils/Colours";
import Configuration from "@/Configuration";
import { Prisma } from "@/utils/prisma";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import {
    ensureEphemeralReply,
    respondToInteraction,
} from "@/utils/interactionResponses";
import {
    getStaffProfileBoard,
    ensureStaffProfile,
    writeStaffAudit,
    getQuotaProgress,
    incrementQuotaLog,
    setQuotaRule,
    submitLeave,
    reviewLeave,
    getUserLeaves,
    listPendingLeaves,
    getLeave,
    type LeaveDecision,
    issuePunishment,
    listPunishments,
    revokePunishment,
    type StaffPunishmentType,
    type StaffPunishmentSeverity,
    evaluateEligibility,
    requestPromotion,
    reviewPromotion,
    listPromotionRequests,
} from "@/services/StaffOSService";
import {
    DEPARTMENT_CHOICES,
    RANK_CHOICES,
    departmentLabel,
    rankLabel,
    isDepartmentKey,
    isRankKey,
    resolveStaffCommandContext,
} from "@/utils/staffCommands";
import { sendStaffEnrollmentInvites } from "@/services/StaffServerService/invites";
import { invalidateSessionStaffContext } from "@/services/StaffService/sessionContext";

import { Subcommand } from "@sapphire/plugin-subcommands";
import {
    ChatInputCommandInteraction,
    ContainerBuilder,
    EmbedBuilder,
    SectionBuilder,
    SeparatorBuilder,
    TextDisplayBuilder,
    ThumbnailBuilder,
} from "discord.js";

const METRIC_CHOICES = [
    { name: "Reports handled (auto: moderation)", value: "reports_handled" },
    { name: "Tickets closed (auto: support)", value: "tickets_closed" },
    { name: "Events hosted", value: "events_hosted" },
    { name: "Audits", value: "audits" },
    { name: "Reviews", value: "reviews" },
    { name: "Custom", value: "custom" },
] as const;

const parseDate = (value: string): Date | null => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (!match) return null;
    const date = new Date(
        Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
    );
    return Number.isNaN(date.getTime()) ? null : date;
};

const ymd = (date: Date) => date.toISOString().slice(0, 10);

export default class StaffCommand extends Subcommand {
    public constructor(
        context: Subcommand.LoaderContext,
        options: Subcommand.Options,
    ) {
        super(context, {
            ...options,
            name: "staff",
            subcommands: [
                { name: "profile", chatInputRun: "profileCmd" },
                {
                    name: "enroll",
                    type: "group",
                    entries: [
                        { name: "add", chatInputRun: "enrollAdd" },
                        { name: "remove", chatInputRun: "enrollRemove" },
                        {
                            name: "change-rank",
                            chatInputRun: "enrollChangeRank",
                        },
                    ],
                },
                {
                    name: "quota",
                    type: "group",
                    entries: [
                        { name: "view", chatInputRun: "quotaView" },
                        { name: "set", chatInputRun: "quotaSet" },
                        { name: "log", chatInputRun: "quotaLog" },
                    ],
                },
                {
                    name: "leave",
                    type: "group",
                    entries: [
                        { name: "request", chatInputRun: "leaveRequest" },
                        { name: "list", chatInputRun: "leaveList" },
                        { name: "review", chatInputRun: "leaveReview" },
                    ],
                },
                {
                    name: "strike",
                    type: "group",
                    entries: [
                        { name: "add", chatInputRun: "strikeAdd" },
                        { name: "remove", chatInputRun: "strikeRemove" },
                        { name: "list", chatInputRun: "strikeList" },
                    ],
                },
                {
                    name: "promote",
                    type: "group",
                    entries: [
                        {
                            name: "eligibility",
                            chatInputRun: "promoteEligibility",
                        },
                        { name: "request", chatInputRun: "promoteRequest" },
                        { name: "queue", chatInputRun: "promoteQueue" },
                        { name: "review", chatInputRun: "promoteReview" },
                    ],
                },
            ],
        });
    }

    public override async registerApplicationCommands(
        registry: Subcommand.Registry,
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                builder
                    .setName("staff")
                    .setDescription("Staff Operating System.")
                    .addSubcommand((sub) =>
                        sub
                            .setName("profile")
                            .setDescription("View a staff profile board.")
                            .addUserOption((opt) =>
                                opt
                                    .setName("user")
                                    .setDescription("Defaults to you."),
                            ),
                    )
                    .addSubcommandGroup((group) =>
                        group
                            .setName("enroll")
                            .setDescription("Department enrollment.")
                            .addSubcommand((sub) =>
                                sub
                                    .setName("add")
                                    .setDescription(
                                        "Enroll a user into a department.",
                                    )
                                    .addUserOption((opt) =>
                                        opt
                                            .setName("user")
                                            .setDescription("User.")
                                            .setRequired(true),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("department")
                                            .setDescription("Department.")
                                            .setRequired(true)
                                            .addChoices(...DEPARTMENT_CHOICES),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("rank")
                                            .setDescription(
                                                "Starting rank (default Base).",
                                            )
                                            .addChoices(...RANK_CHOICES),
                                    ),
                            )
                            .addSubcommand((sub) =>
                                sub
                                    .setName("remove")
                                    .setDescription(
                                        "Remove a user from a department.",
                                    )
                                    .addUserOption((opt) =>
                                        opt
                                            .setName("user")
                                            .setDescription("User.")
                                            .setRequired(true),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("department")
                                            .setDescription("Department.")
                                            .setRequired(true)
                                            .addChoices(...DEPARTMENT_CHOICES),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("reason")
                                            .setDescription("Reason.")
                                            .setRequired(true),
                                    ),
                            )
                            .addSubcommand((sub) =>
                                sub
                                    .setName("change-rank")
                                    .setDescription("Change a staffer's rank.")
                                    .addUserOption((opt) =>
                                        opt
                                            .setName("user")
                                            .setDescription("User.")
                                            .setRequired(true),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("department")
                                            .setDescription("Department.")
                                            .setRequired(true)
                                            .addChoices(...DEPARTMENT_CHOICES),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("rank")
                                            .setDescription("New rank.")
                                            .setRequired(true)
                                            .addChoices(...RANK_CHOICES),
                                    ),
                            ),
                    )
                    .addSubcommandGroup((group) =>
                        group
                            .setName("quota")
                            .setDescription("Quota progress and rules.")
                            .addSubcommand((sub) =>
                                sub
                                    .setName("view")
                                    .setDescription("View quota progress.")
                                    .addUserOption((opt) =>
                                        opt
                                            .setName("user")
                                            .setDescription("Defaults to you."),
                                    ),
                            )
                            .addSubcommand((sub) =>
                                sub
                                    .setName("set")
                                    .setDescription(
                                        "Set a department quota rule (leaders).",
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("department")
                                            .setDescription("Department.")
                                            .setRequired(true)
                                            .addChoices(...DEPARTMENT_CHOICES),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("metric")
                                            .setDescription("What to count.")
                                            .setRequired(true)
                                            .addChoices(...METRIC_CHOICES),
                                    )
                                    .addIntegerOption((opt) =>
                                        opt
                                            .setName("target")
                                            .setDescription("Target amount.")
                                            .setRequired(true)
                                            .setMinValue(1),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("period")
                                            .setDescription("Cycle length.")
                                            .addChoices(
                                                {
                                                    name: "Monthly",
                                                    value: "monthly",
                                                },
                                                {
                                                    name: "Weekly",
                                                    value: "weekly",
                                                },
                                            ),
                                    ),
                            )
                            .addSubcommand((sub) =>
                                sub
                                    .setName("log")
                                    .setDescription(
                                        "Add to a staffer's quota (leaders).",
                                    )
                                    .addUserOption((opt) =>
                                        opt
                                            .setName("user")
                                            .setDescription("Staff member.")
                                            .setRequired(true),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("department")
                                            .setDescription("Department.")
                                            .setRequired(true)
                                            .addChoices(...DEPARTMENT_CHOICES),
                                    )
                                    .addIntegerOption((opt) =>
                                        opt
                                            .setName("amount")
                                            .setDescription("Amount to add.")
                                            .setRequired(true),
                                    ),
                            ),
                    )
                    .addSubcommandGroup((group) =>
                        group
                            .setName("leave")
                            .setDescription("Leaves of absence.")
                            .addSubcommand((sub) =>
                                sub
                                    .setName("request")
                                    .setDescription(
                                        "Request a leave of absence.",
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("reason")
                                            .setDescription("Reason.")
                                            .setRequired(true),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("start")
                                            .setDescription(
                                                "Start (YYYY-MM-DD).",
                                            )
                                            .setRequired(true),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("end")
                                            .setDescription("End (YYYY-MM-DD).")
                                            .setRequired(true),
                                    )
                                    .addBooleanOption((opt) =>
                                        opt
                                            .setName("emergency")
                                            .setDescription("Emergency leave?"),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("department")
                                            .setDescription(
                                                "Affected department.",
                                            )
                                            .addChoices(...DEPARTMENT_CHOICES),
                                    ),
                            )
                            .addSubcommand((sub) =>
                                sub
                                    .setName("list")
                                    .setDescription(
                                        "List your leaves, or pending (leaders).",
                                    )
                                    .addBooleanOption((opt) =>
                                        opt
                                            .setName("pending")
                                            .setDescription(
                                                "Show review queue (leaders).",
                                            ),
                                    ),
                            )
                            .addSubcommand((sub) =>
                                sub
                                    .setName("review")
                                    .setDescription("Review a leave (leaders).")
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("id")
                                            .setDescription("Leave ID.")
                                            .setRequired(true),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("decision")
                                            .setDescription("Decision.")
                                            .setRequired(true)
                                            .addChoices(
                                                {
                                                    name: "Approve",
                                                    value: "approve",
                                                },
                                                {
                                                    name: "Reject",
                                                    value: "reject",
                                                },
                                                {
                                                    name: "Request more info",
                                                    value: "request_info",
                                                },
                                            ),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("note")
                                            .setDescription("Reviewer note."),
                                    ),
                            ),
                    )
                    .addSubcommandGroup((group) =>
                        group
                            .setName("strike")
                            .setDescription("Staff punishments (leaders).")
                            .addSubcommand((sub) =>
                                sub
                                    .setName("add")
                                    .setDescription("Issue a staff punishment.")
                                    .addUserOption((opt) =>
                                        opt
                                            .setName("user")
                                            .setDescription("Staff member.")
                                            .setRequired(true),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("type")
                                            .setDescription("Punishment tier.")
                                            .setRequired(true)
                                            .addChoices(
                                                {
                                                    name: "Reminder",
                                                    value: "reminder",
                                                },
                                                {
                                                    name: "Vintoken deduction",
                                                    value: "deduction",
                                                },
                                                {
                                                    name: "Strike",
                                                    value: "strike",
                                                },
                                                {
                                                    name: "Demotion",
                                                    value: "demotion",
                                                },
                                                {
                                                    name: "Removal",
                                                    value: "removal",
                                                },
                                            ),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("reason")
                                            .setDescription("Reason.")
                                            .setRequired(true),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("severity")
                                            .setDescription(
                                                "Severity (severe never expires).",
                                            )
                                            .addChoices(
                                                {
                                                    name: "Minor",
                                                    value: "minor",
                                                },
                                                {
                                                    name: "Major",
                                                    value: "major",
                                                },
                                                {
                                                    name: "Severe",
                                                    value: "severe",
                                                },
                                            ),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("department")
                                            .setDescription(
                                                "Department (demotion/removal).",
                                            )
                                            .addChoices(...DEPARTMENT_CHOICES),
                                    )
                                    .addIntegerOption((opt) =>
                                        opt
                                            .setName("vintokens")
                                            .setDescription(
                                                "Vintokens to deduct (deduction).",
                                            )
                                            .setMinValue(1),
                                    ),
                            )
                            .addSubcommand((sub) =>
                                sub
                                    .setName("remove")
                                    .setDescription(
                                        "Revoke a punishment by ID.",
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("id")
                                            .setDescription("Punishment ID.")
                                            .setRequired(true),
                                    ),
                            )
                            .addSubcommand((sub) =>
                                sub
                                    .setName("list")
                                    .setDescription(
                                        "List a staffer's punishments.",
                                    )
                                    .addUserOption((opt) =>
                                        opt
                                            .setName("user")
                                            .setDescription("Defaults to you."),
                                    ),
                            ),
                    )
                    .addSubcommandGroup((group) =>
                        group
                            .setName("promote")
                            .setDescription("Promotion center.")
                            .addSubcommand((sub) =>
                                sub
                                    .setName("eligibility")
                                    .setDescription(
                                        "Check your promotion eligibility.",
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("department")
                                            .setDescription("Department.")
                                            .setRequired(true)
                                            .addChoices(...DEPARTMENT_CHOICES),
                                    ),
                            )
                            .addSubcommand((sub) =>
                                sub
                                    .setName("request")
                                    .setDescription(
                                        "Request a promotion review.",
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("department")
                                            .setDescription("Department.")
                                            .setRequired(true)
                                            .addChoices(...DEPARTMENT_CHOICES),
                                    ),
                            )
                            .addSubcommand((sub) =>
                                sub
                                    .setName("queue")
                                    .setDescription(
                                        "View open promotion requests (leaders).",
                                    ),
                            )
                            .addSubcommand((sub) =>
                                sub
                                    .setName("review")
                                    .setDescription(
                                        "Approve or reject a promotion (leaders).",
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("id")
                                            .setDescription("Request ID.")
                                            .setRequired(true),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("decision")
                                            .setDescription("Decision.")
                                            .setRequired(true)
                                            .addChoices(
                                                {
                                                    name: "Approve",
                                                    value: "approve",
                                                },
                                                {
                                                    name: "Reject",
                                                    value: "reject",
                                                },
                                            ),
                                    )
                                    .addStringOption((opt) =>
                                        opt
                                            .setName("note")
                                            .setDescription("Reviewer note."),
                                    ),
                            ),
                    ),
            {
                includeWebsiteGuilds: true,
                additionalGuildIds: [Configuration.discordApp.servers.main],
            },
        );
    }

    // ── profile ──────────────────────────────────────────────────────────────
    public async profileCmd(interaction: ChatInputCommandInteraction) {
        if (!(await ensureEphemeralReply(interaction))) return;
        const context = await resolveStaffCommandContext(interaction);
        if (!context) return this.notInGuild(interaction);

        const target = interaction.options.getUser("user") ?? interaction.user;
        const board = await getStaffProfileBoard(target.id, context.guildId);
        if (!board.isStaff) {
            return respondToInteraction(interaction, {
                content: `${target} is not a staff member in this server.`,
            });
        }

        const departments = board.departments.length
            ? board.departments
                  .map(
                      (entry) =>
                          `• **${entry.label}**, ${entry.rankLabel ?? "—"}`,
                  )
                  .join("\n")
            : "*No departments*";
        const quota = board.quota.length
            ? board.quota
                  .map(
                      (entry) =>
                          `• ${entry.departmentLabel}: ${entry.counted}/${entry.target} (${entry.percent}%)`,
                  )
                  .join("\n")
            : "*No quotas configured*";

        const overview = new ContainerBuilder()
            .setAccentColor(0x5865f2)
            .addSectionComponents(
                new SectionBuilder()
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(
                            [
                                "## Staff Profile Board",
                                "A compact snapshot of staff standing, quota health, and promotion readiness.",
                            ].join("\n"),
                        ),
                    )
                    .setThumbnailAccessory(
                        new ThumbnailBuilder().setURL(
                            target.displayAvatarURL(),
                        ),
                    ),
            )
            .addSeparatorComponents(new SeparatorBuilder())
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "### Role & Status",
                        `Rank: **${board.highestRankLabel ?? "Unranked"}**`,
                        `Leave: **${board.leaveStatusLabel}**`,
                        `Departments: **${board.departments.length}**`,
                    ].join("\n"),
                ),
            )
            .addSeparatorComponents(new SeparatorBuilder())
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "### Performance",
                        `Activity: **${board.activityScore}/100**`,
                        `Trust: **${board.trustScore}/100**`,
                        `Active strikes: **${board.activeStrikes}**`,
                        `Vintokens: **${board.vinTokens.toLocaleString()}**`,
                    ].join("\n"),
                ),
            );

        const details = new ContainerBuilder()
            .setAccentColor(0x5865f2)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    ["### Departments", departments].join("\n"),
                ),
            )
            .addSeparatorComponents(new SeparatorBuilder())
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    ["### Quota Progress", quota].join("\n"),
                ),
            )
            .addSeparatorComponents(new SeparatorBuilder())
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "### Promotion",
                        board.promotionEligible
                            ? "**Eligible for review**\nEligibility does not guarantee promotion."
                            : "**Not currently eligible**",
                    ].join("\n"),
                ),
            );

        return respondToInteraction(interaction, {
            components: [overview, details],
            flags: ["IsComponentsV2"],
        });
    }

    // ── enroll ───────────────────────────────────────────────────────────────
    public async enrollAdd(interaction: ChatInputCommandInteraction) {
        const ctx = await this.leaderContext(interaction);
        if (!ctx) return;
        const target = interaction.options.getUser("user", true);
        const department = interaction.options.getString("department", true);
        const rank = interaction.options.getString("rank") ?? "base";
        if (target.bot)
            return respondToInteraction(interaction, {
                content: "You cannot enroll a bot.",
            });
        if (!isDepartmentKey(department) || !isRankKey(rank))
            return respondToInteraction(interaction, {
                content: "Unknown department or rank.",
            });

        const existing = await Prisma.staffDepartmentAssignment.findFirst({
            where: {
                userId: target.id,
                department,
                active: true,
                OR: [{ guildId: ctx.guildId }, { guildId: null }],
            },
        });
        if (existing)
            return respondToInteraction(interaction, {
                content: `${target} is already enrolled in **${departmentLabel(department)}**.`,
            });

        await Prisma.userProfile.upsert({
            where: { discordId: target.id },
            create: { discordId: target.id },
            update: {},
        });
        await Prisma.staffDepartmentAssignment.create({
            data: {
                userId: target.id,
                department,
                rank,
                guildId: ctx.guildId,
                joinedAt: new Date(),
                active: true,
                source: "native",
            },
        });
        await ensureStaffProfile(target.id, ctx.guildId);
        await Prisma.staffProfile.update({
            where: {
                userId_guildId: { userId: target.id, guildId: ctx.guildId },
            },
            data: { rankSince: new Date() },
        });
        // The web session caches a staff snapshot for 10 minutes; without this
        // the new enrollment does not reach the dashboard until it expires.
        invalidateSessionStaffContext(target.id);
        await writeStaffAudit({
            guildId: ctx.guildId,
            actorId: ctx.actorId,
            action: "staff_enroll.add",
            targetId: target.id,
            metadata: { department, rank },
        });
        await this.dm(
            interaction,
            target.id,
            new EmbedBuilder()
                .setColor(0x57f287)
                .setTitle(`Welcome to ${departmentLabel(department)}!`)
                .setDescription(
                    `You have been enrolled into **${departmentLabel(department)}** as a **${rankLabel(rank)}**.`,
                )
                .setTimestamp(),
        );
        const inviteResult = await sendStaffEnrollmentInvites({
            userId: target.id,
            department,
            actorId: ctx.actorId,
            reason: "Staff enrollment via /staff enroll",
        });
        const inviteNote = inviteResult.delivered
            ? "Server invite DM delivered."
            : inviteResult.invites.some((entry) => entry.url)
              ? "Could not DM their server invites."
              : inviteResult.invites.some(
                      (entry) => entry.skipped === "already_member",
                  )
                ? "They are already in the staff servers, no invite DM needed."
                : "No server invite DM was sent.";
        return respondToInteraction(interaction, {
            content: `Enrolled ${target} into **${departmentLabel(department)}** as a **${rankLabel(rank)}**.\n${inviteNote}`,
        });
    }

    public async enrollRemove(interaction: ChatInputCommandInteraction) {
        const ctx = await this.leaderContext(interaction);
        if (!ctx) return;
        const target = interaction.options.getUser("user", true);
        const department = interaction.options.getString("department", true);
        const reason = interaction.options.getString("reason", true);
        if (!isDepartmentKey(department))
            return respondToInteraction(interaction, {
                content: "Unknown department.",
            });

        const result = await Prisma.staffDepartmentAssignment.updateMany({
            where: {
                userId: target.id,
                department,
                active: true,
                OR: [{ guildId: ctx.guildId }, { guildId: null }],
            },
            data: { active: false },
        });
        if (result.count === 0)
            return respondToInteraction(interaction, {
                content: `${target} is not enrolled in **${departmentLabel(department)}**.`,
            });
        // Revocation has to bite immediately, otherwise the removed member keeps
        // staff dashboard access until the cached session snapshot expires.
        invalidateSessionStaffContext(target.id);
        await writeStaffAudit({
            guildId: ctx.guildId,
            actorId: ctx.actorId,
            action: "staff_enroll.remove",
            targetId: target.id,
            metadata: { department, reason },
        });
        await this.dm(
            interaction,
            target.id,
            new EmbedBuilder()
                .setColor(Colours.Brand.Danger)
                .setTitle(`Removed from ${departmentLabel(department)}`)
                .setDescription(
                    `You have been removed from **${departmentLabel(department)}**.\nReason: ${reason}`,
                )
                .setTimestamp(),
        );
        return respondToInteraction(interaction, {
            content: `Removed ${target} from **${departmentLabel(department)}**.`,
        });
    }

    public async enrollChangeRank(interaction: ChatInputCommandInteraction) {
        const ctx = await this.leaderContext(interaction);
        if (!ctx) return;
        const target = interaction.options.getUser("user", true);
        const department = interaction.options.getString("department", true);
        const rank = interaction.options.getString("rank", true);
        if (!isDepartmentKey(department) || !isRankKey(rank))
            return respondToInteraction(interaction, {
                content: "Unknown department or rank.",
            });

        const assignment = await Prisma.staffDepartmentAssignment.findFirst({
            where: {
                userId: target.id,
                department,
                active: true,
                OR: [{ guildId: ctx.guildId }, { guildId: null }],
            },
        });
        if (!assignment)
            return respondToInteraction(interaction, {
                content: `${target} is not enrolled in **${departmentLabel(department)}**.`,
            });
        await Prisma.staffDepartmentAssignment.update({
            where: { id: assignment.id },
            data: { rank },
        });
        await ensureStaffProfile(target.id, ctx.guildId);
        await Prisma.staffProfile.update({
            where: {
                userId_guildId: { userId: target.id, guildId: ctx.guildId },
            },
            data: { rankSince: new Date(), lastPromotedAt: new Date() },
        });
        // Rank gates senior-only areas, so the cached snapshot must be dropped.
        invalidateSessionStaffContext(target.id);
        await writeStaffAudit({
            guildId: ctx.guildId,
            actorId: ctx.actorId,
            action: "staff_enroll.change_rank",
            targetId: target.id,
            metadata: { department, from: assignment.rank, to: rank },
        });
        return respondToInteraction(interaction, {
            content: `Updated ${target}'s rank in **${departmentLabel(department)}** to **${rankLabel(rank)}**.`,
        });
    }

    // ── quota ────────────────────────────────────────────────────────────────
    public async quotaView(interaction: ChatInputCommandInteraction) {
        if (!(await ensureEphemeralReply(interaction))) return;
        const context = await resolveStaffCommandContext(interaction);
        if (!context) return this.notInGuild(interaction);
        const target = interaction.options.getUser("user") ?? interaction.user;
        if (target.id !== context.actorId && !context.isLeader)
            return respondToInteraction(interaction, {
                content: "Only leaders can view another staffer's quota.",
            });
        const progress = await getQuotaProgress(target.id, context.guildId);
        if (!progress.length)
            return respondToInteraction(interaction, {
                content: `${target} has no quota-bearing departments.`,
            });
        const embed = new EmbedBuilder()
            .setColor(Colours.Brand.Mint)
            .setTitle(`Quota, ${target.username}`)
            .setDescription(
                progress
                    .map(
                        (entry) =>
                            `**${entry.departmentLabel}** (${entry.cycleKey})\n${entry.counted}/${entry.target}, ${entry.percent}% - tier: ${entry.tier}${entry.auto ? " - auto" : ""}`,
                    )
                    .join("\n\n"),
            );
        return respondToInteraction(interaction, { embeds: [embed] });
    }

    public async quotaSet(interaction: ChatInputCommandInteraction) {
        const ctx = await this.leaderContext(interaction);
        if (!ctx) return;
        const department = interaction.options.getString("department", true);
        const metric = interaction.options.getString("metric", true);
        const target = interaction.options.getInteger("target", true);
        const period =
            (interaction.options.getString("period") as "monthly" | "weekly") ??
            "monthly";
        if (!isDepartmentKey(department))
            return respondToInteraction(interaction, {
                content: "Unknown department.",
            });
        await setQuotaRule({
            guildId: ctx.guildId,
            department,
            metric: metric as any,
            target,
            period,
            actorId: ctx.actorId,
        });
        return respondToInteraction(interaction, {
            content: `Set **${departmentLabel(department)}** quota to **${target} ${metric}** per ${period}.`,
        });
    }

    public async quotaLog(interaction: ChatInputCommandInteraction) {
        const ctx = await this.leaderContext(interaction);
        if (!ctx) return;
        const user = interaction.options.getUser("user", true);
        const department = interaction.options.getString("department", true);
        const amount = interaction.options.getInteger("amount", true);
        if (!isDepartmentKey(department))
            return respondToInteraction(interaction, {
                content: "Unknown department.",
            });
        const result = await incrementQuotaLog(
            user.id,
            ctx.guildId,
            department,
            amount,
            ctx.actorId,
        );
        return respondToInteraction(interaction, {
            content: `Logged ${amount} for ${user} in **${departmentLabel(department)}**, now ${result.counted}/${result.target} (${result.percent}%).`,
        });
    }

    // ── leave ────────────────────────────────────────────────────────────────
    public async leaveRequest(interaction: ChatInputCommandInteraction) {
        if (!(await ensureEphemeralReply(interaction))) return;
        const context = await resolveStaffCommandContext(interaction);
        if (!context) return this.notInGuild(interaction);
        const reason = interaction.options.getString("reason", true);
        const start = parseDate(interaction.options.getString("start", true));
        const end = parseDate(interaction.options.getString("end", true));
        const emergency = interaction.options.getBoolean("emergency") ?? false;
        const department = interaction.options.getString("department");
        if (!start || !end)
            return respondToInteraction(interaction, {
                content: "Dates must be in YYYY-MM-DD format.",
            });
        if (end <= start)
            return respondToInteraction(interaction, {
                content: "End date must be after the start date.",
            });
        if (department && !isDepartmentKey(department))
            return respondToInteraction(interaction, {
                content: "Unknown department.",
            });
        const leave = await submitLeave({
            userId: context.actorId,
            guildId: context.guildId,
            department: department ?? null,
            reason,
            startDate: start,
            endDate: end,
            emergency,
        });
        return respondToInteraction(interaction, {
            content: `Leave request submitted (ID \`${leave.id}\`). Management will review it.`,
        });
    }

    public async leaveList(interaction: ChatInputCommandInteraction) {
        if (!(await ensureEphemeralReply(interaction))) return;
        const context = await resolveStaffCommandContext(interaction);
        if (!context) return this.notInGuild(interaction);
        const pending = interaction.options.getBoolean("pending") ?? false;
        if (pending) {
            if (!context.isLeader)
                return respondToInteraction(interaction, {
                    content: "Only leaders can view the review queue.",
                });
            const leaves = await listPendingLeaves(context.guildId);
            if (!leaves.length)
                return respondToInteraction(interaction, {
                    content: "No pending leave requests.",
                });
            const embed = new EmbedBuilder()
                .setColor(Colours.Brand.Warn)
                .setTitle("Pending Leave Requests")
                .setDescription(
                    leaves
                        .map(
                            (leave) =>
                                `\`${leave.id}\`, <@${leave.userId}>${leave.emergency ? " ⚠️" : ""}\n${ymd(leave.startDate)} → ${ymd(leave.endDate)} - ${leave.reason}`,
                        )
                        .join("\n\n"),
                );
            return respondToInteraction(interaction, { embeds: [embed] });
        }
        const leaves = await getUserLeaves(context.actorId, context.guildId);
        if (!leaves.length)
            return respondToInteraction(interaction, {
                content: "You have no leave requests.",
            });
        const embed = new EmbedBuilder()
            .setColor(Colours.Brand.Mint)
            .setTitle("Your Leave Requests")
            .setDescription(
                leaves
                    .map(
                        (leave) =>
                            `\`${leave.id}\`, **${leave.status}**\n${ymd(leave.startDate)} → ${ymd(leave.endDate)} - ${leave.reason}`,
                    )
                    .join("\n\n"),
            );
        return respondToInteraction(interaction, { embeds: [embed] });
    }

    public async leaveReview(interaction: ChatInputCommandInteraction) {
        const ctx = await this.leaderContext(interaction);
        if (!ctx) return;
        const id = interaction.options.getString("id", true);
        const decision = interaction.options.getString(
            "decision",
            true,
        ) as LeaveDecision;
        const note = interaction.options.getString("note") ?? undefined;
        const leave = await getLeave(id);
        if (!leave || leave.guildId !== ctx.guildId)
            return respondToInteraction(interaction, {
                content: "Leave request not found in this server.",
            });
        await reviewLeave(id, ctx.actorId, decision, note);
        return respondToInteraction(interaction, {
            content: `Leave \`${id}\` marked **${decision}**.`,
        });
    }

    // ── strike ───────────────────────────────────────────────────────────────
    public async strikeAdd(interaction: ChatInputCommandInteraction) {
        const ctx = await this.leaderContext(interaction);
        if (!ctx) return;
        const target = interaction.options.getUser("user", true);
        const type = interaction.options.getString(
            "type",
            true,
        ) as StaffPunishmentType;
        const reason = interaction.options.getString("reason", true);
        const severity =
            (interaction.options.getString(
                "severity",
            ) as StaffPunishmentSeverity | null) ?? "minor";
        const department = interaction.options.getString("department");
        const vintokens = interaction.options.getInteger("vintokens") ?? 0;
        if (department && !isDepartmentKey(department))
            return respondToInteraction(interaction, {
                content: "Unknown department.",
            });
        if (type === "deduction" && vintokens <= 0)
            return respondToInteraction(interaction, {
                content:
                    "Provide a positive `vintokens` amount for a deduction.",
            });
        const result = await issuePunishment({
            userId: target.id,
            guildId: ctx.guildId,
            type,
            reason,
            severity,
            issuedBy: ctx.actorId,
            department: department ?? null,
            vinTokenAmount: vintokens,
        });
        return respondToInteraction(interaction, {
            content: `Issued **${type}** to ${target} (\`${result.punishmentId}\`).${result.sideEffect ? `\n${result.sideEffect}` : ""}`,
        });
    }

    public async strikeRemove(interaction: ChatInputCommandInteraction) {
        const ctx = await this.leaderContext(interaction);
        if (!ctx) return;
        const id = interaction.options.getString("id", true);
        const revoked = await revokePunishment(id, ctx.actorId);
        return respondToInteraction(interaction, {
            content: revoked
                ? `Revoked punishment \`${id}\`.`
                : "Punishment not found.",
        });
    }

    public async strikeList(interaction: ChatInputCommandInteraction) {
        if (!(await ensureEphemeralReply(interaction))) return;
        const context = await resolveStaffCommandContext(interaction);
        if (!context) return this.notInGuild(interaction);
        const target = interaction.options.getUser("user") ?? interaction.user;
        if (target.id !== context.actorId && !context.isLeader)
            return respondToInteraction(interaction, {
                content: "Only leaders can view another staffer's punishments.",
            });
        const punishments = await listPunishments(target.id, context.guildId);
        if (!punishments.length)
            return respondToInteraction(interaction, {
                content: `${target} has no punishments on record.`,
            });
        const embed = new EmbedBuilder()
            .setColor(Colours.Brand.Danger)
            .setTitle(`Punishments, ${target.username}`)
            .setDescription(
                punishments
                    .slice(0, 15)
                    .map(
                        (entry) =>
                            `\`${entry.id}\`, **${entry.type}** (${entry.severity})${entry.active ? "" : " - revoked/expired"}\n${entry.reason}`,
                    )
                    .join("\n\n"),
            );
        return respondToInteraction(interaction, { embeds: [embed] });
    }

    // ── promote ──────────────────────────────────────────────────────────────
    public async promoteEligibility(interaction: ChatInputCommandInteraction) {
        if (!(await ensureEphemeralReply(interaction))) return;
        const context = await resolveStaffCommandContext(interaction);
        if (!context) return this.notInGuild(interaction);
        const department = interaction.options.getString("department", true);
        if (!isDepartmentKey(department))
            return respondToInteraction(interaction, {
                content: "Unknown department.",
            });
        const result = await evaluateEligibility(
            context.actorId,
            context.guildId,
            department,
        );
        return respondToInteraction(interaction, {
            embeds: [this.eligibilityEmbed(department, result)],
        });
    }

    public async promoteRequest(interaction: ChatInputCommandInteraction) {
        if (!(await ensureEphemeralReply(interaction))) return;
        const context = await resolveStaffCommandContext(interaction);
        if (!context) return this.notInGuild(interaction);
        const department = interaction.options.getString("department", true);
        if (!isDepartmentKey(department))
            return respondToInteraction(interaction, {
                content: "Unknown department.",
            });
        const outcome = await requestPromotion(
            context.actorId,
            context.guildId,
            department,
        );
        if (!outcome.ok)
            return respondToInteraction(interaction, {
                content: outcome.reason,
            });
        const embed = this.eligibilityEmbed(department, outcome.eligibility);
        embed.setFooter({
            text: `Request ${outcome.request.id} - status: ${outcome.request.status}`,
        });
        return respondToInteraction(interaction, {
            content:
                "Promotion request submitted. Eligible for review, not a guaranteed promotion.",
            embeds: [embed],
        });
    }

    public async promoteQueue(interaction: ChatInputCommandInteraction) {
        const ctx = await this.leaderContext(interaction);
        if (!ctx) return;
        const requests = await listPromotionRequests(ctx.guildId);
        const open = requests.filter(
            (request) =>
                request.status === "pending" ||
                request.status === "eligible_review",
        );
        if (!open.length)
            return respondToInteraction(interaction, {
                content: "No open promotion requests.",
            });
        const embed = new EmbedBuilder()
            .setColor(Colours.Brand.Warn)
            .setTitle("Open Promotion Requests")
            .setDescription(
                open
                    .map(
                        (request) =>
                            `\`${request.id}\`, <@${request.userId}>\n${departmentLabel(request.department as any)}: ${request.fromRank} → ${request.toRank} - ${request.eligible ? "eligible" : "not eligible"}`,
                    )
                    .join("\n\n"),
            );
        return respondToInteraction(interaction, { embeds: [embed] });
    }

    public async promoteReview(interaction: ChatInputCommandInteraction) {
        const ctx = await this.leaderContext(interaction);
        if (!ctx) return;
        const id = interaction.options.getString("id", true);
        const decision = interaction.options.getString("decision", true) as
            | "approve"
            | "reject";
        const note = interaction.options.getString("note") ?? undefined;
        const request = await Prisma.staffPromotionRequest.findUnique({
            where: { id },
        });
        if (!request || request.guildId !== ctx.guildId)
            return respondToInteraction(interaction, {
                content: "Promotion request not found in this server.",
            });
        await reviewPromotion(id, ctx.actorId, decision, note);
        return respondToInteraction(interaction, {
            content: `Promotion \`${id}\` marked **${decision}**.${decision === "approve" ? ` <@${request.userId}> is now ${request.toRank}.` : ""}`,
        });
    }

    // ── helpers ──────────────────────────────────────────────────────────────
    private async notInGuild(interaction: ChatInputCommandInteraction) {
        return respondToInteraction(interaction, {
            content: "This command can only be used inside a server.",
        });
    }

    /** Defer, resolve context, and require leader. Returns null when blocked. */
    private async leaderContext(interaction: ChatInputCommandInteraction) {
        if (!(await ensureEphemeralReply(interaction))) return null;
        const context = await resolveStaffCommandContext(interaction);
        if (!context) {
            await this.notInGuild(interaction);
            return null;
        }
        if (!context.isLeader) {
            await respondToInteraction(interaction, {
                content: "Only department leaders (or superusers) can do this.",
            });
            return null;
        }
        return context;
    }

    private eligibilityEmbed(
        department: string,
        result: Awaited<ReturnType<typeof evaluateEligibility>>,
    ) {
        return new EmbedBuilder()
            .setColor(
                result.eligible ? Colours.Brand.Success : Colours.Brand.Danger,
            )
            .setTitle(
                `Promotion Eligibility, ${departmentLabel(department as any)}`,
            )
            .setDescription(result.note)
            .addFields(
                result.checks.map((check) => ({
                    name: `${check.passed ? "✅" : "❌"} ${check.label}`,
                    value: check.detail,
                    inline: false,
                })),
            );
    }

    private async dm(
        interaction: ChatInputCommandInteraction,
        userId: string,
        embed: EmbedBuilder,
    ) {
        try {
            const user = await interaction.client.users.fetch(userId);
            await user.send({ embeds: [embed] });
        } catch {
            // DMs disabled, ignore.
        }
    }
}
