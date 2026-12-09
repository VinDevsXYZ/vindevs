import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { Prisma } from "@utils/prisma";

const RECOGNITION_REWARD_MILESTONES = [
    { threshold: 100, vinyls: 200 },
    { threshold: 250, vinyls: 500 },
    { threshold: 500, vinyls: 1000 },
] as const;

const REVIEW_DECISIONS = ["approve", "reject"] as const;
const INFRACTION_OPTIONS = ["pending", "clean", "issues"] as const;
const BACKGROUND_OPTIONS = ["pending", "clear", "flagged"] as const;
const RISK_OPTIONS = ["low", "medium", "high", "critical"] as const;
const VOUCH_ACTIONS = ["none", "mute_7d", "mute_30d", "ban", "clear"] as const;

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

const coerceOneOf = <T extends readonly string[]>(
    value: unknown,
    accepted: T,
    fallback: T[number]
): T[number] => {
    if (typeof value !== "string") return fallback;
    const normalized = value.trim().toLowerCase();
    return (accepted.find((entry) => entry === normalized) as T[number]) ?? fallback;
};

const parseDecision = (value: unknown) => {
    if (typeof value !== "string") return null;
    const normalized = value.trim().toLowerCase();
    return REVIEW_DECISIONS.find((entry) => entry === normalized) ?? null;
};

const ACTIVE_REVIEW_LOCKS = new Set<string>();

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const access = await resolveStaffAccessSnapshot(session.user.id);
    const canReview = isSuperuser || hasDepartment(access, "marketplace");
    if (!canReview) {
        return res.status(403).json({
            success: false,
            error: "Marketplace staff access required.",
        });
    }

    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!id) {
        return res.status(400).json({
            success: false,
            error: "Missing moon rating review id.",
        });
    }

    if (ACTIVE_REVIEW_LOCKS.has(id)) {
        return res.status(429).json({
            success: false,
            error: "This moon rating review is already being processed.",
        });
    }
    ACTIVE_REVIEW_LOCKS.add(id);

    try {
        const decision = parseDecision(req.body?.decision);
        if (!decision) {
            return res.status(400).json({
                success: false,
                error: "Invalid review decision.",
            });
        }
        const infractionsCheck = coerceOneOf(
            req.body?.infractionsCheck,
            INFRACTION_OPTIONS,
            "pending"
        );
        const backgroundCheck = coerceOneOf(
            req.body?.backgroundCheck,
            BACKGROUND_OPTIONS,
            "pending"
        );
        const riskScore = coerceOneOf(req.body?.riskScore, RISK_OPTIONS, "medium");
        const vouchAction = coerceOneOf(req.body?.vouchAction, VOUCH_ACTIONS, "none");
        const note =
            typeof req.body?.note === "string"
                ? req.body.note.trim().slice(0, 1000)
                : "";

        if (decision === "reject" && note.length < 4) {
            return res.status(400).json({
                success: false,
                error: "Add a short reviewer note when rejecting a moon rating.",
            });
        }

        const review = await Prisma.moonRatingReview.findUnique({
            where: { id },
        });

        if (!review) {
            return res.status(404).json({
                success: false,
                error: "Moon rating review not found.",
            });
        }

        if (review.status !== "PENDING") {
            return res.json({
                success: true,
                duplicate: true,
                status: review.status,
            });
        }

        const reviewSelections = {
            infractionsCheck,
            backgroundCheck,
            riskScore,
            vouchAction,
        };

        let approvedRating: {
            score: number;
            ratingCount: number;
            averageScore: number | null;
            recognitionPoints: number;
            vinylsRewardTotal: number;
        } | null = null;

        if (decision === "approve") {
            approvedRating = await Prisma.$transaction(async (tx) => {
                const existing = await tx.middlemanCaseRating.findUnique({
                    where: {
                        caseId_raterId_targetId: {
                            caseId: review.caseId,
                            raterId: review.raterId,
                            targetId: review.targetId,
                        },
                    },
                });

                const nextFeedback =
                    (review.reasons && review.reasons.trim().length
                        ? review.reasons
                        : review.feedback
                    ).slice(0, 1024);

                const rating = existing
                    ? await tx.middlemanCaseRating.update({
                          where: { id: existing.id },
                          data: {
                              score: review.score,
                              feedback: nextFeedback,
                          },
                      })
                    : await tx.middlemanCaseRating.create({
                          data: {
                              caseId: review.caseId,
                              raterId: review.raterId,
                              targetId: review.targetId,
                              score: review.score,
                              feedback: nextFeedback,
                          },
                      });

                const previousScore = existing ? normalizeMoonScore(existing.score) : 0;
                const delta = normalizeMoonScore(rating.score) - previousScore;

                const targetProfile = await tx.userProfile.upsert({
                    where: { discordId: review.targetId },
                    create: {
                        discordId: review.targetId,
                        recognitionPoints: 0,
                    },
                    update: {},
                    select: {
                        discordId: true,
                        recognitionPoints: true,
                        recognitionRewardMilestones: true,
                        vinylsBalance: true,
                    },
                });

                const currentPoints = targetProfile.recognitionPoints ?? 0;
                const nextPoints = Math.max(0, currentPoints + delta);
                const currentMilestones = Array.from(
                    new Set(targetProfile.recognitionRewardMilestones ?? [])
                ).sort((a, b) => a - b);
                const grantedMilestones: Array<{ threshold: number; vinyls: number }> = [];
                let vinylsRewardTotal = 0;

                if (delta > 0) {
                    RECOGNITION_REWARD_MILESTONES.forEach((milestone) => {
                        if (
                            currentPoints < milestone.threshold &&
                            nextPoints >= milestone.threshold &&
                            !currentMilestones.includes(milestone.threshold)
                        ) {
                            currentMilestones.push(milestone.threshold);
                            grantedMilestones.push({
                                threshold: milestone.threshold,
                                vinyls: milestone.vinyls,
                            });
                            vinylsRewardTotal += milestone.vinyls;
                        }
                    });
                }

                const updatedProfile = await tx.userProfile.update({
                    where: { discordId: review.targetId },
                    data: {
                        recognitionPoints: nextPoints,
                        ...(grantedMilestones.length
                            ? {
                                  recognitionRewardMilestones: currentMilestones.sort(
                                      (a, b) => a - b
                                  ),
                                  vinylsBalance:
                                      (targetProfile.vinylsBalance ?? 0) +
                                      vinylsRewardTotal,
                              }
                            : {}),
                    },
                    select: {
                        recognitionPoints: true,
                    },
                });

                const targetRatings = await tx.middlemanCaseRating.findMany({
                    where: {
                        caseId: review.caseId,
                        targetId: review.targetId,
                    },
                    select: { score: true },
                });
                const ratingCount = targetRatings.length;
                const averageScore =
                    ratingCount > 0
                        ? Number(
                              (
                                  targetRatings.reduce(
                                      (sum, entry) => sum + normalizeMoonScore(entry.score),
                                      0
                                  ) / ratingCount
                              ).toFixed(2)
                          )
                        : null;

                await tx.moonRatingReview.update({
                    where: { id: review.id },
                    data: {
                        status: "APPROVED",
                        reviewerId: session.user.id,
                        reviewerNote: note || null,
                        reviewSelections,
                        reviewedAt: new Date(),
                    },
                });

                return {
                    score: normalizeMoonScore(rating.score),
                    ratingCount,
                    averageScore,
                    recognitionPoints: updatedProfile.recognitionPoints ?? 0,
                    vinylsRewardTotal,
                };
            });
        } else {
            await Prisma.moonRatingReview.update({
                where: { id: review.id },
                data: {
                    status: "REJECTED",
                    reviewerId: session.user.id,
                    reviewerNote: note || null,
                    reviewSelections,
                    reviewedAt: new Date(),
                },
            });
        }

        if (vouchAction !== "none") {
            const now = Date.now();
            let until: Date | null = null;
            if (vouchAction === "mute_7d") {
                until = new Date(now + 7 * 24 * 60 * 60 * 1000);
            } else if (vouchAction === "mute_30d") {
                until = new Date(now + 30 * 24 * 60 * 60 * 1000);
            } else if (vouchAction === "ban") {
                until = new Date(now + 3650 * 24 * 60 * 60 * 1000);
            }

            await Prisma.userProfile
                .upsert({
                    where: { discordId: review.raterId },
                    create: {
                        discordId: review.raterId,
                        vouchMuteUntil: until,
                        vouchMuteReason:
                            vouchAction === "clear"
                                ? null
                                : note ||
                                  `Auto action from moon rating moderation (${vouchAction}).`,
                        vouchMuteById: vouchAction === "clear" ? null : session.user.id,
                    },
                    update: {
                        vouchMuteUntil: vouchAction === "clear" ? null : until,
                        vouchMuteReason:
                            vouchAction === "clear"
                                ? null
                                : note ||
                                  `Auto action from moon rating moderation (${vouchAction}).`,
                        vouchMuteById: vouchAction === "clear" ? null : session.user.id,
                    },
                })
                .catch(() => null);
        }

        return res.json({
            success: true,
            status: decision === "approve" ? "APPROVED" : "REJECTED",
            reviewId: review.id,
            approvedRating,
        });
    } catch (error: any) {
        console.error("Failed to review moon rating:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Failed to review moon rating.",
        });
    } finally {
        ACTIVE_REVIEW_LOCKS.delete(id);
    }
}
