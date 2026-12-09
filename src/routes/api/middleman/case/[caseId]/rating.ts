import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { Prisma } from "@utils/prisma";
import { fetchDiscordMember } from "@/services/secondProfileService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { resolveMiddlemanUserSummaries } from "@/services/MiddlemanService/messaging";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import {
    MOON_PHASES,
    MOON_SCORE_MAX,
    MOON_SCORE_MIN,
    moonPhaseForScore,
} from "@/utils/moonRating";

const RECOGNITION_REWARD_MILESTONES = [
    { threshold: 100, vinyls: 200 },
    { threshold: 250, vinyls: 500 },
    { threshold: 500, vinyls: 1000 },
] as const;

const describeMoonPhase = (score: number) => {
    const match = moonPhaseForScore(score);
    return match
        ? `${match.icon} ${match.label}`
        : `${score}/${MOON_SCORE_MAX}`;
};

const toMoonPhaseScore = (value: unknown) => {
    const parsed =
        typeof value === "number"
            ? value
            : typeof value === "string"
            ? Number(value.trim())
            : NaN;
    if (!Number.isFinite(parsed)) return null;
    const score = Math.trunc(parsed);
    // Reject rather than clamp: an out-of-range score is bad input, not a
    // rating to round into the nearest legal value.
    return score >= MOON_SCORE_MIN && score <= MOON_SCORE_MAX ? score : null;
};

const normalizeMoonScore = (value: unknown) => {
    const parsed =
        typeof value === "number"
            ? value
            : typeof value === "string"
            ? Number(value.trim())
            : NaN;
    if (!Number.isFinite(parsed)) return 1;
    return Math.max(1, Math.min(5, Math.trunc(parsed)));
};

const isClosedForRatings = (caseRecord: {
    status: string;
    dealStage?: string | null;
}) => {
    const stage = String(caseRecord.dealStage ?? "").toUpperCase();
    if (stage) {
        // Protected Deal cases: only genuine completions unlock ratings, a
        // declined/expired offer must never allow rating-bombing.
        return stage === "COMPLETED" || caseRecord.status === "COMPLETED";
    }
    return caseRecord.status === "COMPLETED" || caseRecord.status === "CANCELLED";
};

const resolveCaseAccess = async (caseId: string, userId: string) => {
    const caseRecord = await Prisma.middlemanCase.findUnique({
        where: { id: caseId },
    });

    if (!caseRecord) {
        return {
            status: 404,
            error: "Case not found.",
            caseRecord: null,
        } as const;
    }
    if (isHiddenGuildId(caseRecord.guildId)) {
        return {
            status: 404,
            error: "Case not found.",
            caseRecord: null,
        } as const;
    }

    const isSuperuser = canManageVinDevsStaff(userId);
    const member = await fetchDiscordMember(userId, caseRecord.guildId);
    const memberRoleIds = member
        ? member.roles.cache.map((role) => role.id)
        : [];
    const access = await resolveStaffAccessSnapshot(userId, {
        guildId: caseRecord.guildId,
        memberRoleIds,
    });
    const hasGuildAccess =
        hasDepartment(access, "scam_investigation") ||
        hasDepartment(access, "administration");
    const isAssigned =
        caseRecord.assignedMiddlemanId === userId ||
        caseRecord.requesterId === userId;
    const isDeveloper = caseRecord.developerId === userId;
    const isClient = caseRecord.clientId === userId;
    const isParticipant = isDeveloper || isClient;

    if (!isSuperuser && !hasGuildAccess && !isAssigned && !isParticipant) {
        return {
            status: 403,
            error: "You are not allowed to view this case.",
            caseRecord: null,
        } as const;
    }

    return {
        status: 200,
        caseRecord,
    } as const;
};

type CaseParticipantRole = "DEVELOPER" | "CLIENT" | "MIDDLEMAN";

const resolveParticipantMap = (caseRecord: {
    developerId: string;
    clientId: string;
    assignedMiddlemanId: string | null;
}) => {
    const map: Record<CaseParticipantRole, string | null> = {
        DEVELOPER: caseRecord.developerId,
        CLIENT: caseRecord.clientId,
        MIDDLEMAN: caseRecord.assignedMiddlemanId,
    };
    return map;
};

const findRoleForUser = (
    participantMap: Record<CaseParticipantRole, string | null>,
    userId: string
): CaseParticipantRole | null => {
    if (participantMap.DEVELOPER === userId) return "DEVELOPER";
    if (participantMap.CLIENT === userId) return "CLIENT";
    if (participantMap.MIDDLEMAN === userId) return "MIDDLEMAN";
    return null;
};

const resolveRolesForUser = (
    participantMap: Record<CaseParticipantRole, string | null>,
    userId: string
) => {
    const roles: CaseParticipantRole[] = [];
    if (participantMap.DEVELOPER === userId) roles.push("DEVELOPER");
    if (participantMap.CLIENT === userId) roles.push("CLIENT");
    if (participantMap.MIDDLEMAN === userId) roles.push("MIDDLEMAN");
    return roles;
};

const buildParticipantSummaries = async ({
    caseRecord,
    viewerId,
}: {
    caseRecord: {
        id: string;
        developerId: string;
        clientId: string;
        assignedMiddlemanId: string | null;
    };
    viewerId: string;
}) => {
    const participantMap = resolveParticipantMap(caseRecord);
    const viewerRoles = resolveRolesForUser(participantMap, viewerId);
    const viewerRole = viewerRoles[0] ?? null;
    const participants = (
        [
            { role: "DEVELOPER" as const, id: participantMap.DEVELOPER },
            { role: "CLIENT" as const, id: participantMap.CLIENT },
            { role: "MIDDLEMAN" as const, id: participantMap.MIDDLEMAN },
        ] as const
    ).filter(
        (entry): entry is { role: CaseParticipantRole; id: string } =>
            typeof entry.id === "string" && entry.id.length > 0
    );

    const participantIds = participants.map((entry) => entry.id);
    const [userSummaries, profiles, ratings, pendingReviews] = await Promise.all([
        resolveMiddlemanUserSummaries(participantIds),
        Prisma.userProfile.findMany({
            where: { discordId: { in: participantIds } },
            select: {
                discordId: true,
                recognitionPoints: true,
                recognitionRewardMilestones: true,
            },
        }),
        Prisma.middlemanCaseRating.findMany({
            where: { caseId: caseRecord.id },
            select: {
                targetId: true,
                raterId: true,
                score: true,
                feedback: true,
            },
        }),
        Prisma.moonRatingReview.findMany({
            where: {
                caseId: caseRecord.id,
                raterId: viewerId,
                status: "PENDING",
            },
            select: {
                id: true,
                targetId: true,
                score: true,
                feedback: true,
            },
        }),
    ]);

    const profileMap = new Map(
        profiles.map((profile) => [profile.discordId, profile])
    );
    const viewerRatings = new Map<string, number>();
    const viewerFeedback = new Map<string, string>();
    const viewerPendingRatings = new Map<string, number>();
    const viewerPendingFeedback = new Map<string, string>();
    const statsMap = new Map<string, { total: number; count: number }>();

    ratings.forEach((rating) => {
        const normalizedScore = normalizeMoonScore(rating.score);
        if (rating.raterId === viewerId) {
            viewerRatings.set(rating.targetId, normalizedScore);
            viewerFeedback.set(rating.targetId, rating.feedback ?? "");
        }
        const current = statsMap.get(rating.targetId) ?? { total: 0, count: 0 };
        current.total += normalizedScore;
        current.count += 1;
        statsMap.set(rating.targetId, current);
    });
    pendingReviews.forEach((review) => {
        const normalizedScore = normalizeMoonScore(review.score);
        viewerPendingRatings.set(review.targetId, normalizedScore);
        viewerPendingFeedback.set(review.targetId, review.feedback ?? "");
    });

    return {
        viewerRole,
        viewerRoles,
        participants: participants.map((participant) => {
            const stats = statsMap.get(participant.id) ?? { total: 0, count: 0 };
            const averageScore =
                stats.count > 0
                    ? Number((stats.total / stats.count).toFixed(2))
                    : null;
            const profile = profileMap.get(participant.id);
            return {
                id: participant.id,
                role: participant.role,
                name:
                    userSummaries.get(participant.id)?.username ??
                    `User ${participant.id.slice(0, 6)}`,
                avatarUrl: userSummaries.get(participant.id)?.avatarUrl ?? null,
                ratingCount: stats.count,
                averageScore,
                viewerScore:
                    viewerPendingRatings.get(participant.id) ??
                    viewerRatings.get(participant.id) ??
                    null,
                viewerFeedback:
                    viewerPendingFeedback.get(participant.id) ??
                    viewerFeedback.get(participant.id) ??
                    "",
                viewerPendingReview: viewerPendingRatings.has(participant.id),
                canBeRatedByViewer:
                    viewerRoles.length > 0 && participant.id !== viewerId,
                recognitionPoints: profile?.recognitionPoints ?? 0,
                recognitionRewardMilestones:
                    profile?.recognitionRewardMilestones ?? [],
            };
        }),
    };
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const caseId = req.params.caseId;
    if (!caseId) {
        return res.status(400).json({
            success: false,
            error: "Missing caseId.",
        });
    }

    const access = await resolveCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({
            success: false,
            error: access.error,
        });
    }
    if (!isClosedForRatings(access.caseRecord)) {
        return res.status(409).json({
            success: false,
            error: "Ratings unlock after the ticket is closed.",
        });
    }

    const summary = await buildParticipantSummaries({
        caseRecord: access.caseRecord,
        viewerId: session.user.id,
    });

    return res.json({
        success: true,
        caseId,
        viewerId: session.user.id,
        viewerRole: summary.viewerRole,
        viewerRoles: summary.viewerRoles,
        milestones: RECOGNITION_REWARD_MILESTONES,
        moonPhases: MOON_PHASES,
        participants: summary.participants,
    });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const caseId = req.params.caseId;
    if (!caseId) {
        return res.status(400).json({
            success: false,
            error: "Missing caseId.",
        });
    }

    const targetId =
        typeof req.body?.targetId === "string" ? req.body.targetId.trim() : "";
    const score = toMoonPhaseScore(req.body?.score);
    const feedback =
        typeof req.body?.feedback === "string" ? req.body.feedback.trim() : "";

    if (!targetId) {
        return res.status(400).json({
            success: false,
            error: "targetId is required.",
        });
    }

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

    if (feedback.length > 1024) {
        return res.status(400).json({
            success: false,
            error: "Feedback must be at most 1024 characters.",
        });
    }

    const access = await resolveCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({
            success: false,
            error: access.error,
        });
    }
    if (!isClosedForRatings(access.caseRecord)) {
        return res.status(409).json({
            success: false,
            error: "Ratings unlock after the ticket is closed.",
        });
    }

    const participantMap = resolveParticipantMap(access.caseRecord);
    const raterRoles = resolveRolesForUser(participantMap, session.user.id);
    const raterRole = raterRoles[0] ?? null;
    const targetRole = findRoleForUser(participantMap, targetId);

    if (!raterRole) {
        return res.status(403).json({
            success: false,
            error: "Only case participants can submit ratings.",
        });
    }
    if (!targetRole) {
        return res.status(400).json({
            success: false,
            error: "Target user is not a participant in this case.",
        });
    }
    if (targetId === session.user.id) {
        return res.status(400).json({
            success: false,
            error: "You cannot rate yourself.",
        });
    }

    const review = await Prisma.$transaction(async (tx) => {
        const pendingReview = await tx.moonRatingReview.upsert({
            where: {
                caseId_raterId_targetId: {
                    caseId,
                    raterId: session.user.id,
                    targetId,
                },
            },
            update: {
                score,
                feedback,
                reasons: feedback,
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
                targetId,
                score,
                feedback,
                reasons: feedback,
                status: "PENDING",
            },
        });

        await tx.middlemanMessage.create({
            data: {
                caseId,
                authorId: session.user.id,
                authorRole: raterRole,
                content: [
                    "Rating Review Submitted",
                    `Rater: ${raterRole} (${session.user.id})`,
                    `Target: ${targetRole} (${targetId})`,
                    `Moon Phase: ${describeMoonPhase(score)} (${score}/5)`,
                    "Status: Pending marketplace review",
                ].join("\n"),
            },
        });

        return pendingReview;
    });

    const summary = await buildParticipantSummaries({
        caseRecord: access.caseRecord,
        viewerId: session.user.id,
    });

    return res.json({
        success: true,
        caseId,
        targetId,
        pendingReview: true,
        reviewId: review.id,
        score: review.score,
        feedback: review.feedback,
        message:
            "Moon review submitted for marketplace review. It will count after staff approval.",
        milestones: RECOGNITION_REWARD_MILESTONES,
        moonPhases: MOON_PHASES,
        participants: summary.participants,
    });
}
