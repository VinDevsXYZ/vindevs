import { Prisma } from "@/utils/prisma";
import { resolveGuildChannelId } from "@/services/GuildService";
import { getStaffServer } from "@/services/StaffServerService";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { searchScamlogs } from "@/community/safety";
import { container } from "@sapphire/framework";
import { EmbedBuilder } from "discord.js";
import crypto from "crypto";

export type BanlogStatus =
    | "UNDER_REVIEW"
    | "CONFIRMED"
    | "ESCALATED"
    | "CLEARED"
    | "WATCHLIST";

export type BanlogSeverity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type BanlogEvidenceQuality =
    | "NONE"
    | "UNVERIFIED"
    | "PARTIAL"
    | "STRONG"
    | "FORENSIC";

export type BanlogCreateInput = {
    targetId: string;
    reason: string;
    createdById: string;
    guildId?: string | null;
    infractionId?: string | null;
    suspectDiscordIds?: string[];
    suspectRobloxIds?: string[];
    suspectUsernames?: string[];
    victimDiscordIds?: string[];
    relatedCaseIds?: string[];
    evidenceLinks?: string[];
    evidenceAttachments?: string[];
    classification?: string | null;
    platforms?: string[];
    amountLost?: string | null;
    status?: string | null;
    severity?: string | null;
    evidenceQuality?: string | null;
    actionsTaken?: string[];
    nextSteps?: string[];
    resolution?: string | null;
    caseNotes?: string | null;
};

export type PersistedBanlogEntry = Awaited<
    ReturnType<typeof normalizeBanlogInput>
> & {
    id: string;
    createdAt?: Date | string | null;
    publishedAt?: Date | string | null;
    scamlogMessageUrl?: string | null;
    updatedAt?: Date | string | null;
};

type PendingBanlog = {
    input: BanlogCreateInput;
    createdAt: number;
};

const PENDING_TTL_MS = 10 * 60_000;
const APPEALS_URL = "https://www.vindevs.xyz/appeals";
const pendingBanlogs = new Map<string, PendingBanlog>();

const sweepPendingBanlogs = () => {
    const cutoff = Date.now() - PENDING_TTL_MS;
    for (const [id, pending] of pendingBanlogs.entries()) {
        if (pending.createdAt < cutoff) pendingBanlogs.delete(id);
    }
};

export const storePendingBanlog = (input: BanlogCreateInput) => {
    sweepPendingBanlogs();
    const id = crypto.randomBytes(8).toString("hex");
    pendingBanlogs.set(id, { input, createdAt: Date.now() });
    return id;
};

export const takePendingBanlog = (id: string) => {
    sweepPendingBanlogs();
    const pending = pendingBanlogs.get(id);
    pendingBanlogs.delete(id);
    return pending?.input ?? null;
};

const STATUS_VALUES = new Set<BanlogStatus>([
    "UNDER_REVIEW",
    "CONFIRMED",
    "ESCALATED",
    "CLEARED",
    "WATCHLIST",
]);

const SEVERITY_VALUES = new Set<BanlogSeverity>([
    "LOW",
    "MEDIUM",
    "HIGH",
    "CRITICAL",
]);

const EVIDENCE_VALUES = new Set<BanlogEvidenceQuality>([
    "NONE",
    "UNVERIFIED",
    "PARTIAL",
    "STRONG",
    "FORENSIC",
]);

const normalizeEnum = <T extends string>(
    value: string | null | undefined,
    allowed: Set<T>,
    fallback: T,
): T => {
    const normalized = String(value ?? "")
        .trim()
        .toUpperCase()
        .replace(/[\s-]+/g, "_") as T;
    return allowed.has(normalized) ? normalized : fallback;
};

const normalizeText = (value: string | null | undefined, limit = 180) => {
    const normalized = String(value ?? "")
        .replace(/\s+/g, " ")
        .trim();
    return normalized.length > limit
        ? normalized.slice(0, limit - 1)
        : normalized;
};

export const splitInvestigationList = (raw: string | null | undefined) =>
    String(raw ?? "")
        .split(/[\n,]+/)
        .map((value) => normalizeText(value, 220))
        .filter(Boolean);

export const splitIdentifierList = (raw: string | null | undefined) =>
    String(raw ?? "")
        .split(/[\n,|\s]+/)
        .map((value) => normalizeText(value, 80))
        .filter(Boolean);

const unique = (values: Array<string | null | undefined>) =>
    Array.from(
        new Set(
            values
                .map((value) => normalizeText(value ?? "", 220))
                .filter(Boolean),
        ),
    );

const truncate = (value: string, max = 1024) =>
    value.length > max ? `${value.slice(0, max - 3)}...` : value;

const formatList = (values: string[], fallback = "None") =>
    values.length ? truncate(values.slice(0, 8).join("\n")) : fallback;

const fieldLabel = (value: string) =>
    value
        .toLowerCase()
        .split("_")
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ");

const severityWeight = (severity: BanlogSeverity) => {
    switch (severity) {
        case "CRITICAL":
            return 45;
        case "HIGH":
            return 32;
        case "MEDIUM":
            return 18;
        case "LOW":
            return 8;
    }
};

const evidenceWeight = (quality: BanlogEvidenceQuality) => {
    switch (quality) {
        case "FORENSIC":
            return 28;
        case "STRONG":
            return 20;
        case "PARTIAL":
            return 10;
        case "UNVERIFIED":
            return 4;
        case "NONE":
            return 0;
    }
};

const hasMoneySignal = (value: string | null | undefined) =>
    Boolean(
        value &&
        /(?:\$|usd|robux|rbx|vintoken|payment|chargeback)/i.test(value),
    );

const buildRiskSignals = async (input: {
    targetId: string;
    reason: string;
    suspectDiscordIds: string[];
    suspectRobloxIds: string[];
    evidenceCount: number;
    amountLost?: string | null;
    infractionId?: string | null;
}) => {
    const subjectIds = unique([input.targetId, ...input.suspectDiscordIds]);
    const [activeBans, priorInfractions, matchedScamlogs, linkedInfraction] =
        await Promise.all([
            subjectIds.length
                ? Prisma.activeBan
                      .findMany({
                          where: { infractionRecipientId: { in: subjectIds } },
                          take: 10,
                      })
                      .catch(() => [])
                : Promise.resolve([]),
            subjectIds.length
                ? Prisma.userInfraction
                      .findMany({
                          where: {
                              infractionRecipientId: { in: subjectIds },
                              infractionType: {
                                  in: ["BAN", "SOFTBAN", "WARN"],
                              },
                          },
                          take: 20,
                      })
                      .catch(() => [])
                : Promise.resolve([]),
            Promise.all(
                unique([
                    input.targetId,
                    ...input.suspectDiscordIds,
                    ...input.suspectRobloxIds,
                ])
                    .slice(0, 8)
                    .map((query) => searchScamlogs(query).catch(() => [])),
            ),
            input.infractionId
                ? Prisma.userInfraction
                      .findUnique({
                          where: { infractionId: input.infractionId },
                      })
                      .catch(() => null)
                : Promise.resolve(null),
        ]);

    const scamlogMatches = matchedScamlogs.flat().length;
    const signals = [
        activeBans.length ? `${activeBans.length} active ban record(s)` : null,
        priorInfractions.length
            ? `${priorInfractions.length} prior moderation infraction(s)`
            : null,
        scamlogMatches ? `${scamlogMatches} scamlog match(es)` : null,
        linkedInfraction
            ? `Linked infraction ${linkedInfraction.infractionId}`
            : null,
        input.evidenceCount >= 3 ? "Multiple evidence sources attached" : null,
        hasMoneySignal(`${input.amountLost ?? ""} ${input.reason}`)
            ? "Payment or asset-loss signal present"
            : null,
        /alt|evad|impersonat|middleman|chargeback|limited|account/i.test(
            input.reason,
        )
            ? "High-risk scam keyword present"
            : null,
    ];

    return {
        activeBanSnapshot: activeBans.length > 0,
        signals: unique(signals),
    };
};

export const normalizeBanlogInput = async (input: BanlogCreateInput) => {
    const targetId = normalizeText(input.targetId, 80);
    const reason = normalizeText(input.reason, 1800);
    const inputSuspectDiscordIds = unique(input.suspectDiscordIds ?? []).filter(
        (value) => /^\d{12,24}$/.test(value),
    );
    const suspectDiscordIds = unique([
        ...(/^\d{12,24}$/.test(targetId) ? [targetId] : []),
        ...inputSuspectDiscordIds,
    ]);
    const suspectRobloxIds = unique(input.suspectRobloxIds ?? []);
    const suspectUsernames = unique([
        ...(!/^\d{12,24}$/.test(targetId) ? [targetId] : []),
        ...(input.suspectUsernames ?? []),
    ]);
    const victimDiscordIds = unique(input.victimDiscordIds ?? []);
    const relatedCaseIds = unique(input.relatedCaseIds ?? []);
    const evidenceLinks = unique(input.evidenceLinks ?? []);
    const evidenceAttachments = unique(input.evidenceAttachments ?? []);
    const platforms = unique(input.platforms ?? []);
    const actionsTaken = unique(input.actionsTaken ?? []);
    const nextSteps = unique(input.nextSteps ?? []);
    const status = normalizeEnum(input.status, STATUS_VALUES, "UNDER_REVIEW");
    const severity = normalizeEnum(input.severity, SEVERITY_VALUES, "MEDIUM");
    const evidenceQuality = normalizeEnum(
        input.evidenceQuality,
        EVIDENCE_VALUES,
        evidenceLinks.length || evidenceAttachments.length ? "PARTIAL" : "NONE",
    );
    const risk = await buildRiskSignals({
        targetId,
        reason,
        suspectDiscordIds,
        suspectRobloxIds,
        evidenceCount: evidenceLinks.length + evidenceAttachments.length,
        amountLost: input.amountLost,
        infractionId: input.infractionId,
    });
    const riskScore = Math.min(
        100,
        severityWeight(severity) +
            evidenceWeight(evidenceQuality) +
            risk.signals.length * 6 +
            Math.min(
                12,
                (evidenceLinks.length + evidenceAttachments.length) * 3,
            ),
    );

    return {
        targetId,
        reason,
        createdById: normalizeText(input.createdById, 80),
        guildId: normalizeText(input.guildId ?? "", 80) || null,
        infractionId: normalizeText(input.infractionId ?? "", 80) || null,
        suspectDiscordIds,
        suspectRobloxIds,
        suspectUsernames,
        victimDiscordIds,
        relatedCaseIds,
        evidenceLinks,
        evidenceAttachments,
        classification: normalizeText(input.classification ?? "", 80) || null,
        platforms,
        amountLost: normalizeText(input.amountLost ?? "", 120) || null,
        status,
        severity,
        evidenceQuality,
        riskScore,
        riskSignals: risk.signals,
        actionsTaken,
        nextSteps,
        resolution: normalizeText(input.resolution ?? "", 500) || null,
        caseNotes: normalizeText(input.caseNotes ?? "", 1200) || null,
        activeBanSnapshot: risk.activeBanSnapshot,
    };
};

export const buildBanlogEmbed = (
    entry: Awaited<ReturnType<typeof normalizeBanlogInput>> & { id?: string },
) => {
    const evidence = [...entry.evidenceLinks, ...entry.evidenceAttachments];
    const color =
        entry.severity === "CRITICAL"
            ? 0xdc2626
            : entry.severity === "HIGH"
              ? 0xf97316
              : entry.severity === "MEDIUM"
                ? 0xeab308
                : 0x22c55e;

    const embed = new EmbedBuilder()
        .setTitle(
            entry.id
                ? `Scam Investigation ${entry.id.slice(0, 8)}`
                : "Scam Investigation Preview",
        )
        .setDescription(truncate(entry.reason || "No summary provided.", 3800))
        .setColor(color)
        .addFields(
            {
                name: "Case Status",
                value: [
                    `Status: ${fieldLabel(entry.status)}`,
                    `Severity: ${fieldLabel(entry.severity)}`,
                    `Evidence: ${fieldLabel(entry.evidenceQuality)}`,
                    `Risk: ${entry.riskScore}/100`,
                ].join("\n"),
                inline: true,
            },
            {
                name: "Suspects",
                value: formatList([
                    ...entry.suspectDiscordIds.map((id) => `<@${id}> (${id})`),
                    ...entry.suspectRobloxIds.map((id) => `Roblox: ${id}`),
                    ...entry.suspectUsernames.map(
                        (name) => `Username: ${name}`,
                    ),
                ]),
                inline: true,
            },
            {
                name: "Victims / Scope",
                value: formatList([
                    ...entry.victimDiscordIds.map((id) => `<@${id}> (${id})`),
                    ...(entry.guildId ? [`Guild: ${entry.guildId}`] : []),
                    ...(entry.platforms.length
                        ? [`Platforms: ${entry.platforms.join(", ")}`]
                        : []),
                    ...(entry.amountLost ? [`Loss: ${entry.amountLost}`] : []),
                ]),
                inline: true,
            },
            {
                name: "Risk Signals",
                value: formatList(
                    entry.riskSignals,
                    "No automatic risk signals.",
                ),
                inline: false,
            },
            {
                name: "Evidence",
                value: formatList(evidence, "No evidence attached."),
                inline: false,
            },
        )
        .setTimestamp(new Date());

    const actionLines = [
        ...entry.actionsTaken.map((action) => `Action: ${action}`),
        ...entry.nextSteps.map((step) => `Next: ${step}`),
        ...(entry.resolution ? [`Resolution: ${entry.resolution}`] : []),
        ...(entry.infractionId ? [`Infraction: ${entry.infractionId}`] : []),
        ...(entry.relatedCaseIds.length
            ? [`Related: ${entry.relatedCaseIds.join(", ")}`]
            : []),
    ];

    if (entry.classification || actionLines.length || entry.caseNotes) {
        embed.addFields({
            name: "Investigation Handling",
            value: formatList(
                [
                    ...(entry.classification
                        ? [`Classification: ${entry.classification}`]
                        : []),
                    ...actionLines,
                    ...(entry.caseNotes ? [`Notes: ${entry.caseNotes}`] : []),
                ],
                "No handling notes.",
            ),
            inline: false,
        });
    }

    if (entry.id) {
        embed.addFields({
            name: "Appeals",
            value: `Appeal this scam action: ${APPEALS_URL}?type=scam&reference=${encodeURIComponent(
                entry.id,
            )}`,
            inline: false,
        });
    }

    return embed;
};

export const createBanlogEntry = async (input: BanlogCreateInput) => {
    const normalized = await normalizeBanlogInput(input);
    await Prisma.userProfile.upsert({
        where: { discordId: normalized.createdById },
        create: { discordId: normalized.createdById },
        update: {},
    });

    const entry = await Prisma.banlogEntry.create({
        data: normalized as any,
    });

    return { entry: entry as unknown as PersistedBanlogEntry, normalized };
};

export const publishBanlogEntry = async (
    entry: PersistedBanlogEntry,
    guildId?: string | null,
) => {
    const embed = buildBanlogEmbed({
        targetId: entry.targetId,
        reason: entry.reason,
        createdById: entry.createdById,
        guildId: entry.guildId ?? null,
        infractionId: entry.infractionId ?? null,
        suspectDiscordIds: entry.suspectDiscordIds ?? [],
        suspectRobloxIds: entry.suspectRobloxIds ?? [],
        suspectUsernames: entry.suspectUsernames ?? [],
        victimDiscordIds: entry.victimDiscordIds ?? [],
        relatedCaseIds: entry.relatedCaseIds ?? [],
        evidenceLinks: entry.evidenceLinks ?? [],
        evidenceAttachments: entry.evidenceAttachments ?? [],
        classification: entry.classification ?? null,
        platforms: entry.platforms ?? [],
        amountLost: entry.amountLost ?? null,
        status: normalizeEnum(
            entry.status,
            STATUS_VALUES,
            "UNDER_REVIEW",
        ),
        severity: normalizeEnum(
            entry.severity,
            SEVERITY_VALUES,
            "MEDIUM",
        ),
        evidenceQuality: normalizeEnum(
            entry.evidenceQuality,
            EVIDENCE_VALUES,
            "UNVERIFIED",
        ),
        riskScore: entry.riskScore ?? 0,
        riskSignals: entry.riskSignals ?? [],
        actionsTaken: entry.actionsTaken ?? [],
        nextSteps: entry.nextSteps ?? [],
        resolution: entry.resolution ?? null,
        caseNotes: entry.caseNotes ?? null,
        activeBanSnapshot: entry.activeBanSnapshot ?? false,
        id: entry.id,
    });

    const central = await sendStaffLog(
        "scam",
        { embeds: [embed] },
        { sourceGuildId: guildId ?? entry.guildId ?? null },
    );
    if (central.delivered) {
        // The router returns the channel it delivered to but not the message
        // id, so the persisted URL points at the central channel.
        const staffServer = await getStaffServer().catch(() => null);
        const centralUrl =
            staffServer && central.channelId
                ? `https://discord.com/channels/${staffServer.guildId}/${central.channelId}`
                : null;
        await Prisma.banlogEntry.update({
            where: { id: entry.id },
            data: { scamlogMessageUrl: centralUrl, publishedAt: new Date() },
        });
        return centralUrl;
    }

    const channelId = await resolveGuildChannelId(
        guildId ?? entry.guildId ?? null,
        "scamlogAlerts",
    );
    if (!channelId) return null;

    const channel = await container.client.channels.fetch(channelId);
    if (!channel?.isSendable()) return null;

    const sent = await channel.send({
        embeds: [embed],
    });

    await Prisma.banlogEntry.update({
        where: { id: entry.id },
        data: { scamlogMessageUrl: sent.url, publishedAt: new Date() },
    });

    return sent.url;
};
