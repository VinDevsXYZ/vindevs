import { container } from "@sapphire/framework";
import { EmbedBuilder } from "discord.js";
import { Prisma } from "@/utils/prisma";
import { logPrismaError } from "@/utils/prisma";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import {
    STAFF_DEPARTMENT_DEFINITIONS,
    STAFF_RANK_DEFINITIONS,
} from "@/services/StaffService/definitions";

export type StaffAuditEntry = {
    guildId: string;
    actorId: string;
    action: string;
    targetId?: string | null;
    metadata?: Record<string, unknown> | null;
};

const COLOUR_MINT = 0x5fe3c5;
const COLOUR_GOLD = 0xf5c56b;
const COLOUR_RED = 0xed4245;

// Invite delivery is an internal side effect of every enrollment; mirroring
// it doubled each enrollment in the channel. DB row is still written.
const SUPPRESSED_MIRROR_ACTIONS = new Set(["staff_enroll.invites"]);

type EnrollmentCardSpec = {
    title: string;
    color: number;
    description: (targetId: string) => string;
    actorFieldName: string;
    variant: "add" | "remove" | "rank" | "move";
};

const ENROLLMENT_CARDS: Record<string, EnrollmentCardSpec> = {
    "staff_enroll.add": {
        title: "Enrollment Audit, User Enrolled",
        color: COLOUR_MINT,
        description: (targetId) =>
            `<@${targetId}> has been enrolled into a new department.`,
        actorFieldName: "Enrolled By",
        variant: "add",
    },
    "staff_enroll.remove": {
        title: "Enrollment Audit, User Removed",
        color: COLOUR_RED,
        description: (targetId) =>
            `<@${targetId}> has been removed from a department.`,
        actorFieldName: "Actioned By",
        variant: "remove",
    },
    "staff_enroll.change_rank": {
        title: "Enrollment Audit, Rank Updated",
        color: COLOUR_GOLD,
        description: (targetId) => `<@${targetId}>'s rank has been updated.`,
        actorFieldName: "Actioned By",
        variant: "rank",
    },
    "staff_promotion.approve": {
        title: "Enrollment Audit, Rank Updated",
        color: COLOUR_GOLD,
        description: (targetId) => `<@${targetId}>'s rank has been updated.`,
        actorFieldName: "Actioned By",
        variant: "rank",
    },
    "staff_enroll.move": {
        title: "Enrollment Audit, Department Move",
        color: COLOUR_GOLD,
        description: (targetId) =>
            `<@${targetId}> has been moved to a new department.`,
        actorFieldName: "Actioned By",
        variant: "move",
    },
};

const readMetaString = (
    metadata: Record<string, unknown> | null | undefined,
    ...keys: string[]
): string | null => {
    if (!metadata) return null;
    for (const key of keys) {
        const value = metadata[key];
        if (typeof value === "string" && value.trim().length) {
            return value.trim();
        }
    }
    return null;
};

const departmentLabel = (key: string | null): string | null =>
    key
        ? (STAFF_DEPARTMENT_DEFINITIONS.find(
              (definition) => definition.key === key
          )?.label ?? key)
        : null;

const rankLabel = (key: string | null): string | null =>
    key
        ? (STAFF_RANK_DEFINITIONS.find((definition) => definition.key === key)
              ?.label ?? key)
        : null;

// "Department" field value per card variant. Metadata keys observed at the
// call sites (staff.ts / membership.ts / assign.ts): add carries
// {department, rank}; remove carries {department, reason}; change_rank and
// promotion.approve carry {department, from, to} where from/to are RANKS;
// move carries {from, to, rank} where from/to are DEPARTMENTS. The long-form
// fromRank/toRank/fromDepartment/toDepartment spellings are also honoured.
const buildDepartmentValue = (
    variant: EnrollmentCardSpec["variant"],
    metadata: Record<string, unknown> | null | undefined
): string | null => {
    const department = departmentLabel(readMetaString(metadata, "department"));

    if (variant === "move") {
        const from = departmentLabel(
            readMetaString(metadata, "fromDepartment", "from")
        );
        const to = departmentLabel(
            readMetaString(metadata, "toDepartment", "to")
        );
        const rank = rankLabel(readMetaString(metadata, "rank"));
        const rankSuffix = rank ? `, Rank: (*${rank}*)` : "";
        if (from && to) return `**${from}** → **${to}**${rankSuffix}`;
        if (department) return `**${department}**${rankSuffix}`;
        return null;
    }

    if (variant === "rank") {
        const from = rankLabel(readMetaString(metadata, "fromRank", "from"));
        const to = rankLabel(readMetaString(metadata, "toRank", "to"));
        const single = rankLabel(readMetaString(metadata, "rank")) ?? to;
        const rankPart =
            from && to
                ? `(*${from}*) → (*${to}*)`
                : single
                  ? `(*${single}*)`
                  : null;
        if (department && rankPart)
            return `**${department}**, Rank: ${rankPart}`;
        if (department) return `**${department}**`;
        return rankPart ? `Rank: ${rankPart}` : null;
    }

    const rank = rankLabel(readMetaString(metadata, "rank"));
    if (!department) return null;
    return rank ? `**${department}**, Rank: (*${rank}*)` : `**${department}**`;
};

const buildFooterText = (guildId: string): string => {
    if (!guildId || guildId === "global") return "Network-wide";
    const guildName = container.client.guilds.cache.get(guildId)?.name;
    return guildName ? `${guildName} - ${guildId}` : guildId;
};

const applyTargetThumbnail = async (
    embed: EmbedBuilder,
    targetId: string
): Promise<void> => {
    try {
        const user =
            container.client.users.cache.get(targetId) ??
            (await container.client.users.fetch(targetId));
        const avatarUrl = user?.displayAvatarURL({ size: 128 });
        if (avatarUrl) embed.setThumbnail(avatarUrl);
    } catch {
        // Thumbnail is decoration only; skip silently.
    }
};

// "staff_quota.reward" → "Staff Quota, Reward"
const humanizeAction = (action: string): string => {
    const humanized = action
        .split(".")
        .map((part) =>
            part
                .split(/[_\s]+/)
                .filter(Boolean)
                .map((word) => word[0].toUpperCase() + word.slice(1))
                .join(" ")
        )
        .filter(Boolean)
        .join(", ");
    return humanized.length ? humanized : action;
};

const buildEnrollmentEmbed = async (
    entry: StaffAuditEntry,
    card: EnrollmentCardSpec,
    targetId: string
): Promise<EmbedBuilder> => {
    const embed = new EmbedBuilder()
        .setTitle(card.title)
        .setColor(card.color)
        .setDescription(card.description(targetId))
        .setFooter({ text: buildFooterText(entry.guildId) })
        .setTimestamp();

    const departmentValue = buildDepartmentValue(card.variant, entry.metadata);
    embed.addFields(
        ...(departmentValue
            ? [{ name: "Department", value: departmentValue }]
            : []),
        { name: card.actorFieldName, value: `<@${entry.actorId}>` },
        { name: "Time", value: `\`${new Date().toDateString()}\`` }
    );

    await applyTargetThumbnail(embed, targetId);
    return embed;
};

const buildGenericEmbed = (entry: StaffAuditEntry): EmbedBuilder => {
    const lines = [`Actor: <@${entry.actorId}>`];
    if (entry.targetId) lines.push(`Target: <@${entry.targetId}>`);
    return new EmbedBuilder()
        .setTitle(humanizeAction(entry.action))
        .setColor(COLOUR_MINT)
        .setDescription(lines.join("\n"))
        .setFooter({ text: buildFooterText(entry.guildId) })
        .setTimestamp();
};

const mirrorStaffAudit = async (entry: StaffAuditEntry): Promise<void> => {
    if (SUPPRESSED_MIRROR_ACTIONS.has(entry.action)) return;

    const card = ENROLLMENT_CARDS[entry.action];
    const embed =
        card && entry.targetId
            ? await buildEnrollmentEmbed(entry, card, entry.targetId)
            : buildGenericEmbed(entry);

    // The footer already carries the source guild, so the router's
    // attribution line is redundant here.
    await sendStaffLog("staff", { embeds: [embed] }, { attribution: false });
};

/**
 * Records a mutating Staff OS action. Best-effort: a failed audit write must
 * never break the action it is recording, so errors are swallowed (logged).
 */
export const writeStaffAudit = async (entry: StaffAuditEntry): Promise<void> => {
    try {
        await Prisma.staffAuditLog.create({
            data: {
                guildId: entry.guildId,
                actorId: entry.actorId,
                action: entry.action,
                targetId: entry.targetId ?? null,
                metadata: entry.metadata
                    ? JSON.stringify(entry.metadata)
                    : null,
            },
        });
    } catch (error) {
        logPrismaError("StaffOSService.writeStaffAudit", error);
    }

    // Fire-and-forget mirror to the central staff-audit channel; must never
    // affect (or outlive-block) the audit write above.
    try {
        void mirrorStaffAudit(entry).catch(() => null);
    } catch {
        // Mirroring is strictly best-effort.
    }
};

export const listStaffAudit = async (
    guildId: string,
    options?: { limit?: number; actorId?: string; targetId?: string }
) => {
    return Prisma.staffAuditLog.findMany({
        where: {
            guildId,
            ...(options?.actorId ? { actorId: options.actorId } : {}),
            ...(options?.targetId ? { targetId: options.targetId } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: Math.min(Math.max(options?.limit ?? 50, 1), 200),
    });
};
