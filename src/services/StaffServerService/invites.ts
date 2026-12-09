import { container } from "@sapphire/framework";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    EmbedBuilder,
    PermissionFlagsBits,
    type Guild,
    type TextChannel,
} from "discord.js";
import { STAFF_DEPARTMENT_DEFINITIONS } from "@/services/StaffService/definitions";
import { normalizeDepartmentKey } from "@/services/StaffService/permissions";
import { writeStaffAudit } from "@/services/StaffOSService/audit";
import { getStaffServer } from "./index";

export type EnrollmentInviteTarget = "staff_server" | "department_server";

export type EnrollmentInviteResult = {
    delivered: boolean;
    invites: Array<{
        target: EnrollmentInviteTarget;
        guildId: string;
        url?: string;
        skipped?: "already_member" | "unconfigured" | "invite_failed" | "bot_offline";
    }>;
    warning?: string;
};

const INVITE_MAX_AGE_SECONDS = 604_800; // 7 days

const departmentLabelMap = new Map<string, string>(
    STAFF_DEPARTMENT_DEFINITIONS.map((definition) => [
        definition.key,
        definition.label,
    ]),
);

const errorMessage = (error: unknown) =>
    error instanceof Error ? error.message : String(error);

const pickInviteChannel = (guild: Guild): TextChannel | null => {
    const me = guild.members.me;
    if (!me) return null;

    const system = guild.systemChannel;
    if (
        system &&
        system
            .permissionsFor(me)
            ?.has(PermissionFlagsBits.CreateInstantInvite)
    ) {
        return system;
    }

    const candidates = guild.channels.cache
        .filter(
            (channel): channel is TextChannel =>
                channel?.type === ChannelType.GuildText &&
                Boolean(
                    channel
                        .permissionsFor(me)
                        ?.has([
                            PermissionFlagsBits.ViewChannel,
                            PermissionFlagsBits.CreateInstantInvite,
                        ]),
                ),
        )
        .sort((a, b) => a.rawPosition - b.rawPosition);
    return candidates.first() ?? null;
};

/**
 * DMs a freshly-enrolled staff member Link buttons for the central staff
 * server and their department's server. Every failure degrades to a skip or
 * warning, enrollment must never break because an invite could not be made.
 */
export const sendStaffEnrollmentInvites = async (options: {
    userId: string;
    department: string;
    actorId?: string | null;
    reason?: string;
}): Promise<EnrollmentInviteResult> => {
    const invites: EnrollmentInviteResult["invites"] = [];
    const warnings: string[] = [];
    let delivered = false;

    const department = normalizeDepartmentKey(options.department);
    const departmentLabel = department
        ? (departmentLabelMap.get(department) ?? department)
        : options.department;
    const inviteReason =
        options.reason?.trim() || "VinDevs staff enrollment invite";

    try {
        const registration = await getStaffServer().catch(() => null);
        const staffGuildId = registration?.guildId ?? null;
        const departmentGuildId =
            (department
                ? registration?.departmentServers[department]?.guildId
                : null) ?? null;

        // Targets in send order. A department server identical to the staff
        // server collapses into the single staff-server button (no entry).
        const targets: Array<{
            target: EnrollmentInviteTarget;
            guildId: string | null;
        }> = [{ target: "staff_server", guildId: staffGuildId }];
        const collapsesIntoStaffServer = Boolean(
            departmentGuildId && departmentGuildId === staffGuildId,
        );
        if (!collapsesIntoStaffServer) {
            targets.push({
                target: "department_server",
                guildId: departmentGuildId,
            });
        }

        const clientReady = Boolean(container.client?.isReady?.());

        for (const entry of targets) {
            if (!entry.guildId) {
                // No registered staff server / no department mapping: nothing
                // to invite to. Only report the gap for the department slot;
                // an unregistered staff server has no guild id to report.
                if (entry.target === "department_server") {
                    invites.push({
                        target: entry.target,
                        guildId: "",
                        skipped: "unconfigured",
                    });
                }
                continue;
            }

            if (!clientReady) {
                invites.push({
                    target: entry.target,
                    guildId: entry.guildId,
                    skipped: "bot_offline",
                });
                continue;
            }

            let guild: Guild | null = null;
            try {
                guild =
                    container.client.guilds.cache.get(entry.guildId) ??
                    (await container.client.guilds.fetch(entry.guildId));
            } catch {
                guild = null;
            }
            if (!guild) {
                invites.push({
                    target: entry.target,
                    guildId: entry.guildId,
                    skipped: "invite_failed",
                });
                warnings.push(
                    `The bot cannot access ${entry.target === "staff_server" ? "the staff server" : "the department server"} (${entry.guildId}).`,
                );
                continue;
            }

            let alreadyMember = false;
            try {
                alreadyMember = Boolean(
                    await guild.members.fetch(options.userId),
                );
            } catch {
                alreadyMember = false;
            }
            if (alreadyMember) {
                invites.push({
                    target: entry.target,
                    guildId: entry.guildId,
                    skipped: "already_member",
                });
                continue;
            }

            try {
                const channel = pickInviteChannel(guild);
                if (!channel) {
                    throw new Error(
                        "no channel grants the bot Create Invite permission",
                    );
                }
                const invite = await channel.createInvite({
                    maxAge: INVITE_MAX_AGE_SECONDS,
                    maxUses: 1,
                    unique: true,
                    reason: inviteReason,
                });
                invites.push({
                    target: entry.target,
                    guildId: entry.guildId,
                    url: invite.url,
                });
            } catch (error) {
                invites.push({
                    target: entry.target,
                    guildId: entry.guildId,
                    skipped: "invite_failed",
                });
                warnings.push(
                    `Could not create an invite for ${guild.name}: ${errorMessage(error)}`,
                );
            }
        }

        const buttons = invites
            .filter((entry) => entry.url)
            .map((entry) =>
                new ButtonBuilder()
                    .setStyle(ButtonStyle.Link)
                    .setURL(entry.url as string)
                    .setLabel(
                        entry.target === "staff_server"
                            ? "Join VinDevs Staff HQ"
                            : `Join ${departmentLabel} Server`.slice(0, 80),
                    ),
            );

        // No fresh invites means either everything is unconfigured or they
        // are already in every server, either way there is nothing to DM.
        if (buttons.length && clientReady) {
            const serverNames = invites
                .filter((entry) => entry.url)
                .map((entry) =>
                    entry.target === "staff_server"
                        ? "the VinDevs Staff HQ"
                        : `the ${departmentLabel} server`,
                );
            const embed = new EmbedBuilder()
                .setColor(0x5fe3c5)
                .setTitle(`Welcome to ${departmentLabel}`.slice(0, 256))
                .setDescription(
                    `You've been enrolled into **${departmentLabel}**. Use the button${
                        buttons.length > 1 ? "s" : ""
                    } below to join ${serverNames.join(" and ")}. Each invite is single-use and expires in 7 days.`,
                )
                .setFooter({ text: "Staff Operating System" })
                .setTimestamp();

            try {
                const user = await container.client.users.fetch(
                    options.userId,
                );
                await user.send({
                    embeds: [embed],
                    components: [
                        new ActionRowBuilder<ButtonBuilder>().addComponents(
                            ...buttons,
                        ),
                    ],
                });
                delivered = true;
            } catch (error) {
                warnings.push(
                    `Could not DM the enrollment invites: ${errorMessage(error)}`,
                );
            }
        }
    } catch (error) {
        warnings.push(errorMessage(error));
    }

    try {
        void writeStaffAudit({
            guildId: "global",
            actorId: options.actorId ?? options.userId,
            action: "staff_enroll.invites",
            targetId: options.userId,
            metadata: {
                department: department ?? options.department,
                delivered,
                invites: invites.map((entry) => ({
                    target: entry.target,
                    guildId: entry.guildId || null,
                    skipped: entry.skipped ?? null,
                    sent: Boolean(entry.url),
                })),
                warnings,
            },
        });
    } catch {
        // Audit is strictly best-effort.
    }

    return {
        delivered,
        invites,
        ...(warnings.length ? { warning: warnings.join(" ") } : {}),
    };
};
