import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { resolveStaffGuildsForUser } from "@/services/StaffService/access";
import {
    hasAnyDepartmentOf,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { fetchDiscordMember } from "@/services/secondProfileService";
import {
    CreateInfraction,
    CheckHierarchy,
} from "@/services/InfractionService/Infractions/Manager";
import { ScheduleUnmute } from "@/services/InfractionService/Mutes/Manager";
import InfractionMessage from "@/services/InfractionService/Generators/containers/InfractionMessage";
import { FindAltAccounts } from "@/services/ProfileService/Alts/Manager";
import { Prisma } from "@/utils/prisma";
import { container } from "@sapphire/framework";
import {
    DISCORD_TIMEOUT_MAX_MS,
    formatDuration,
    parseModerationDuration,
} from "@/utils/moderation/duration";
import { PermissionFlagsBits } from "discord.js";
import {
    recordModerationAudit,
    sendModerationModlog,
} from "@/utils/moderation/commandSafety";

type GuildResult = {
    guildId: string;
    guildName: string;
    status: "muted" | "skipped" | "error";
    reason?: string;
};

type UserMuteResult = {
    userId: string;
    status: "muted" | "skipped" | "error";
    reason?: string;
    infractionId?: string;
    guilds: GuildResult[];
};

const SNOWFLAKE_RE = /^\d{15,21}$/;
const DEFAULT_TIMEOUT_MS = 12 * 60 * 60 * 1000;
const MIN_TIMEOUT_MS = 60 * 1000;

const normalizeDuration = (value: unknown, now: number) => {
    const duration = parseModerationDuration(
        typeof value === "string" ? value : null,
        {
            now,
            allowPermanent: true,
            defaultMs: DEFAULT_TIMEOUT_MS,
            minMs: MIN_TIMEOUT_MS,
            maxMs: DISCORD_TIMEOUT_MAX_MS,
            capAtMax: true,
        }
    );

    return {
        durationMs: duration.permanent
            ? DISCORD_TIMEOUT_MAX_MS
            : duration.durationMs ?? DEFAULT_TIMEOUT_MS,
        endTimestamp: duration.permanent
            ? String(now + DISCORD_TIMEOUT_MAX_MS)
            : duration.endTimestamp ?? String(now + DEFAULT_TIMEOUT_MS),
        label: duration.permanent
            ? "permanent (capped at Discord 28d timeout limit)"
            : formatDuration(duration.durationMs),
        permanent: duration.permanent,
        capped: duration.capped,
    };
};

const applyMuteForUser = async (options: {
    userId: string;
    actorId: string;
    staffGuilds: Array<{ id: string; name: string }>;
    durationMs: number;
    endTimestamp: string;
    reason: string;
    permanent: boolean;
}): Promise<UserMuteResult> => {
    const { userId, actorId, staffGuilds, durationMs, endTimestamp, reason } =
        options;
    const guildResults: GuildResult[] = [];

    if (canManageVinDevsStaff(userId)) {
        return {
            userId,
            status: "skipped",
            reason: "Superusers cannot be moderated.",
            guilds: [],
        };
    }

    const existingMute = await Prisma.activeMute.findFirst({
        where: { infractionRecipientId: userId },
    });
    if (existingMute) {
        return {
            userId,
            status: "skipped",
            reason: "User already has an active mute.",
            guilds: [],
        };
    }

    const eligible: Array<{
        guildId: string;
        guildName: string;
        member: any;
    }> = [];

    for (const guild of staffGuilds) {
        const guildName = guild.name ?? guild.id;
        const member = await fetchDiscordMember(userId, guild.id);
        if (!member) {
            guildResults.push({
                guildId: guild.id,
                guildName,
                status: "skipped",
                reason: "User not in guild.",
            });
            continue;
        }

        const moderator = await fetchDiscordMember(actorId, guild.id);
        if (!moderator) {
            guildResults.push({
                guildId: guild.id,
                guildName,
                status: "skipped",
                reason: "Staff account missing from guild.",
            });
            continue;
        }

        const hierarchy = CheckHierarchy(moderator, member);
        if (!hierarchy.check) {
            guildResults.push({
                guildId: guild.id,
                guildName,
                status: "skipped",
                reason: hierarchy.reason,
            });
            continue;
        }
        if (!moderator.permissions.has(PermissionFlagsBits.ModerateMembers)) {
            guildResults.push({
                guildId: guild.id,
                guildName,
                status: "skipped",
                reason: "Staff account lacks Moderate Members permission.",
            });
            continue;
        }
        if (!member.moderatable) {
            guildResults.push({
                guildId: guild.id,
                guildName,
                status: "skipped",
                reason: "Bot role or permissions cannot timeout this member.",
            });
            continue;
        }

        eligible.push({
            guildId: guild.id,
            guildName,
            member,
        });
    }

    if (!eligible.length) {
        return {
            userId,
            status: "skipped",
            reason: "User not reachable in your staffed guilds.",
            guilds: guildResults,
        };
    }

    const issuedAt = Date.now();
    const infraction = await CreateInfraction({
        infractionType: "MUTE",
        infractionReason: reason || undefined,
        evidenceLinks: [],
        evidenceAttachments: [],
        infractionAuthorId: actorId,
        infractionRecipientId: userId,
        startTimestamp: String(issuedAt),
        endTimestamp,
    });

    if (!infraction) {
        return {
            userId,
            status: "error",
            reason: "Failed to record infraction.",
            guilds: guildResults,
        };
    }

    let successCount = 0;
    for (const entry of eligible) {
        try {
            await entry.member.timeout(durationMs, reason || "<No reason provided>");
            guildResults.push({
                guildId: entry.guildId,
                guildName: entry.guildName,
                status: "muted",
            });
            successCount += 1;
            const modlog = await sendModerationModlog(
                infraction.infractionId,
                entry.guildId
            );
            if (!modlog.delivered) {
                guildResults[guildResults.length - 1].reason = modlog.warning;
            }
        } catch (error: any) {
            guildResults.push({
                guildId: entry.guildId,
                guildName: entry.guildName,
                status: "error",
                reason: error?.message || "Failed to apply timeout.",
            });
        }
    }

    if (!successCount) {
        await Prisma.userInfraction
            .delete({ where: { infractionId: infraction.infractionId } })
            .catch(() => null);
        return {
            userId,
            status: "error",
            reason: "Unable to mute in any staffed guild.",
            guilds: guildResults,
        };
    }

    await Prisma.activeMute
        .create({
            data: {
                infractionId: infraction.infractionId,
                infractionRecipientId: userId,
                issuedTimestamp: infraction.issuedTimestamp,
                endTimestamp: infraction.endTimestamp ?? null,
            },
        })
        .catch(() => null);

    if (infraction.endTimestamp) {
        await ScheduleUnmute(infraction.infractionId);
    }

    await recordModerationAudit({
        guildId: "global",
        actorId,
        action: "staff_api_mute",
        targetId: userId,
        status: successCount === eligible.length ? "success" : "partial",
        infractionId: infraction.infractionId,
        reason,
        details: { guildResults, durationMs },
    });

    try {
        const embed = await InfractionMessage(infraction.infractionId);
        if (embed) {
            const user =
                container.client.users.cache.get(userId) ??
                (await container.client.users.fetch(userId));
            if (user) {
                await user
                    .send({
                        embeds: [embed],
                    })
                    .catch(() => null);
            }
        }
    } catch (error) {
        console.error("Failed to notify muted user:", error);
    }

    return {
        userId,
        status: "muted",
        infractionId: infraction.infractionId,
        guilds: guildResults,
    };
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const actorId = session.user.id;
    const staffGuilds = await resolveStaffGuildsForUser(actorId);
    const isSuperuser = canManageVinDevsStaff(actorId);
    const access = await resolveStaffAccessSnapshot(actorId);
    const hasModerationAccess =
        isSuperuser ||
        hasAnyDepartmentOf(access, ["moderation", "administration"]);
    if (!hasModerationAccess) {
        return res.status(403).json({
            success: false,
            error: "Moderation or Administration access required.",
        });
    }

    const targetId =
        typeof req.body?.targetId === "string"
            ? req.body.targetId.trim()
            : "";
    if (!targetId || !SNOWFLAKE_RE.test(targetId)) {
        return res.status(400).json({
            success: false,
            error: "Provide a valid Discord user id to mute.",
        });
    }

    const includeAlts = Boolean(req.body?.includeAlts);
    const reason =
        typeof req.body?.reason === "string"
            ? req.body.reason.trim().slice(0, 480)
            : "";
    if (!reason.length) {
        return res.status(400).json({
            success: false,
            error: "Provide a reason for the mute.",
        });
    }

    let duration: ReturnType<typeof normalizeDuration>;
    const now = Date.now();
    try {
        duration = normalizeDuration(req.body?.duration, now);
    } catch (error: any) {
        return res.status(400).json({
            success: false,
            error: error?.message || "Invalid mute length.",
        });
    }

    const altResult = includeAlts
        ? await FindAltAccounts(targetId).catch(() => null)
        : null;

    const evidencePreview = (altResult?.candidates ?? []).map((candidate) => ({
        userId: candidate.discordId,
        relationship: candidate.relationship,
        confidence: candidate.confidence,
        punitiveEligible: candidate.punitiveEligible,
        reasonCodes: candidate.reasonCodes,
        evidence: candidate.evidence,
    }));
    const corroboratedCandidates = new Map(
        (altResult?.candidates ?? [])
            .filter(
                (candidate) =>
                    candidate.relationship === "corroborated" &&
                    candidate.punitiveEligible
            )
            .map((candidate) => [candidate.discordId, candidate])
    );
    const confirmedAltIds: string[] = Array.isArray(req.body?.confirmedAltIds)
        ? Array.from(
              new Set(
                  req.body.confirmedAltIds
                      .filter(
                          (value: unknown): value is string =>
                              typeof value === "string" &&
                              SNOWFLAKE_RE.test(value.trim())
                      )
                      .map((value: string) => value.trim())
              )
          )
        : [];

    if (
        includeAlts &&
        corroboratedCandidates.size > 0 &&
        confirmedAltIds.length === 0
    ) {
        return res.status(409).json({
            success: false,
            requiresAltConfirmation: true,
            error:
                "Review the corroborated account evidence and explicitly confirm each account before applying a bulk mute.",
            targetId,
            altEvidencePreview: evidencePreview,
        });
    }

    const targetIds = new Set<string>([targetId]);
    const altMatches = confirmedAltIds
        .flatMap((id) => {
            const candidate = corroboratedCandidates.get(id);
            return candidate ? [candidate] : [];
        })
        .slice(0, 12);
    for (const alt of altMatches) {
        targetIds.add(alt.discordId);
    }

    const results: UserMuteResult[] = [];
    for (const id of targetIds) {
        const outcome = await applyMuteForUser({
            userId: id,
            actorId,
            staffGuilds: staffGuilds.map((guild) => ({
                id: guild.id,
                name: guild.name,
            })),
            durationMs: duration.durationMs,
            endTimestamp: duration.endTimestamp,
            reason,
            permanent: duration.permanent,
        });
        results.push(outcome);
    }

    const mutedAccounts = results.filter((r) => r.status === "muted").length;
    const mutedGuilds = results.reduce((sum, entry) => {
        const count = entry.guilds?.filter((g) => g.status === "muted").length;
        return sum + (count ?? 0);
    }, 0);

    const warnings: string[] = [];
    if (duration.permanent) {
        warnings.push("Permanent mutes are capped at the Discord timeout limit (28d).");
    }
    if (duration.capped && !duration.permanent) {
        warnings.push("Mute length capped to Discord maximum (28d).");
    }
    const excludedWeakMatches = (altResult?.candidates ?? []).filter(
        (candidate) => !candidate.punitiveEligible
    ).length;
    if (excludedWeakMatches > 0) {
        warnings.push(
            `${excludedWeakMatches} possible or insufficient account link(s) were excluded because weak/IP-only evidence is non-punitive.`
        );
    }

    return res.json({
        success: true,
        message: `Muted ${mutedAccounts} of ${targetIds.size} account(s) across ${mutedGuilds} guild mutes. Length: ${duration.label}.`,
        duration: {
            label: duration.label,
            permanent: duration.permanent,
        },
        results,
        altMatches,
        altEvidencePreview: evidencePreview,
        warnings,
    });
}
