import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import { container } from "@sapphire/framework";
import {
    getAllGuilds,
    getMainServer,
} from "@/services/GuildService";
import { resolveReviewChannelId } from "@/services/MarketplaceService/config";
import {
    MOON_SCORE_MAX,
    MOON_SCORE_MIN,
    moonPhaseForScore,
} from "@/utils/moonRating";

/**
 * Validation stays local because this endpoint must REJECT an out-of-range
 * score rather than clamp it, normalizeMoonScore would silently turn a 9 into
 * a 5 and store a rating the rater never gave.
 */
const toMoonPhaseScore = (value: unknown) => {
    const parsed =
        typeof value === "number"
            ? value
            : typeof value === "string"
              ? Number(value.trim())
              : NaN;
    if (!Number.isFinite(parsed)) return null;
    const score = Math.trunc(parsed);
    return score >= MOON_SCORE_MIN && score <= MOON_SCORE_MAX ? score : null;
};

const describeMoonPhase = (score: number) => {
    const match = moonPhaseForScore(score);
    return match
        ? `${match.icon} ${match.label} (${score}/${MOON_SCORE_MAX})`
        : `${score}/${MOON_SCORE_MAX}`;
};

const normalizeLongText = (value: unknown, maxLength: number) =>
    typeof value === "string" ? value.trim().slice(0, maxLength) : "";

const normalizeOptionalHttpUrl = (value: unknown) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed.length) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return null;
        }
        return parsed.toString().slice(0, 500);
    } catch {
        return null;
    }
};

const resolveReviewTarget = async (preferredGuildId: string | null) => {
    const candidateGuildIds: string[] = [];
    if (preferredGuildId) candidateGuildIds.push(preferredGuildId);

    const mainServer = await getMainServer().catch(() => null);
    if (mainServer?.id && !candidateGuildIds.includes(mainServer.id)) {
        candidateGuildIds.push(mainServer.id);
    }

    const allGuilds = await getAllGuilds().catch(() => []);
    allGuilds.forEach((guild) => {
        if (!guild?.id) return;
        if (!candidateGuildIds.includes(guild.id)) {
            candidateGuildIds.push(guild.id);
        }
    });

    for (const guildId of candidateGuildIds) {
        const channelId = await resolveReviewChannelId(guildId).catch(() => null);
        if (!channelId) continue;
        const channel =
            container.client.channels.cache.get(channelId) ??
            (await container.client.channels.fetch(channelId).catch(() => null));
        if (!channel || !(channel as any).isTextBased?.()) continue;
        return { guildId, channelId, channel: channel as any };
    }

    return null;
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const slug = typeof req.params.slug === "string" ? req.params.slug.trim() : "";
    if (!slug) {
        return res.status(400).json({
            success: false,
            error: "Missing portfolio slug.",
        });
    }

    const portfolio = await Prisma.portfolio.findUnique({
        where: { slug },
        select: {
            id: true,
            slug: true,
            title: true,
            discordId: true,
        },
    });

    if (!portfolio) {
        return res.status(404).json({
            success: false,
            error: "Portfolio not found.",
        });
    }

    if (portfolio.discordId === session.user.id) {
        return res.status(400).json({
            success: false,
            error: "You cannot rate your own portfolio.",
        });
    }

    const caseId =
        typeof req.body?.caseId === "string" ? req.body.caseId.trim() : "";
    if (!caseId) {
        return res.status(400).json({
            success: false,
            error: "caseId is required.",
        });
    }

    const caseRecord = await Prisma.middlemanCase.findUnique({
        where: { id: caseId },
        select: {
            id: true,
            guildId: true,
            status: true,
            requesterId: true,
            developerId: true,
            clientId: true,
            assignedMiddlemanId: true,
        },
    });

    if (!caseRecord || caseRecord.status !== "COMPLETED") {
        return res.status(404).json({
            success: false,
            error: "Completed case not found.",
        });
    }

    if (caseRecord.developerId !== portfolio.discordId) {
        return res.status(403).json({
            success: false,
            error: "This case does not belong to the selected developer.",
        });
    }

    const isParticipant =
        caseRecord.requesterId === session.user.id ||
        caseRecord.clientId === session.user.id ||
        caseRecord.assignedMiddlemanId === session.user.id;
    if (!isParticipant) {
        return res.status(403).json({
            success: false,
            error: "Only completed deal participants can submit moon ratings.",
        });
    }

    const score = toMoonPhaseScore(req.body?.score);
    const feedback = normalizeLongText(req.body?.feedback, 1024);
    const interactions = normalizeLongText(req.body?.interactions, 600);
    const reasons = normalizeLongText(req.body?.reasons, 900);
    const evidenceUrl = normalizeOptionalHttpUrl(req.body?.evidenceUrl);

    if (score === null) {
        return res.status(400).json({
            success: false,
            error: "Moon phase must be an integer between 1 and 5.",
        });
    }

    if (feedback.length < 6) {
        return res.status(400).json({
            success: false,
            error: "Feedback must contain at least 6 characters.",
        });
    }

    const review = await Prisma.moonRatingReview.upsert({
        where: {
            caseId_raterId_targetId: {
                caseId,
                raterId: session.user.id,
                targetId: portfolio.discordId,
            },
        },
        update: {
            score,
            feedback,
            evidenceUrl,
            interactions: interactions || null,
            reasons: reasons || null,
            status: "PENDING",
            reviewerId: null,
            reviewerNote: null,
            reviewSelections: null,
            reviewedAt: null,
            reviewGuildId: null,
            reviewChannelId: null,
            reviewMessageId: null,
        },
        create: {
            caseId,
            raterId: session.user.id,
            targetId: portfolio.discordId,
            score,
            feedback,
            evidenceUrl,
            interactions: interactions || null,
            reasons: reasons || null,
            status: "PENDING",
        },
    });

    let reviewGuildId: string | null = null;
    let reviewChannelId: string | null = null;
    let reviewMessageId: string | null = null;

    const target = await resolveReviewTarget(caseRecord.guildId ?? null);
    if (target) {
        reviewGuildId = target.guildId;
        reviewChannelId = target.channelId;

        const unix = Math.floor(Date.now() / 1000);
        const lines = [
            "## 🌙 Moon Rating Pending Review",
            `**Moon rating:** ${describeMoonPhase(score)}`,
            `**User:** <@${session.user.id}>`,
            `**Developer:** <@${portfolio.discordId}>`,
            `**Time:** <t:${unix}:F>`,
            `**Evidence:** ${evidenceUrl || "Not provided"}`,
            `**Interactions:** ${interactions || "Not provided"}`,
            `**Reasons:** ${reasons || feedback}`,
            `**Case:** ${caseId}`,
            `**Review ID:** \`${review.id}\``,
            "-# Review from Staff > Marketplace > Moon Ratings to run infractions/background/risk/vouch checks.",
        ];

        const message = await target.channel
            .send({
                content: lines.join("\n"),
            })
            .catch(() => null);

        reviewMessageId = message?.id ?? null;
    }

    await Prisma.moonRatingReview.update({
        where: { id: review.id },
        data: {
            reviewGuildId,
            reviewChannelId,
            reviewMessageId,
        },
    });

    return res.json({
        success: true,
        pendingReview: true,
        reviewId: review.id,
        message:
            "Moon review submitted. Marketplace staff will review evidence before it appears publicly.",
    });
}
