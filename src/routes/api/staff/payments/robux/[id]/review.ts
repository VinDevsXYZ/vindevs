import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { Prisma } from "@utils/prisma";
import { creditVinTokens } from "@/services/ExperienceService";
import { encodeMiddlemanMessageContent } from "@/services/MiddlemanService/messagePayload";
import { createUserNotification } from "@/services/UserNotificationService";
import Configuration from "@/Configuration";
import { getRobloxPayoutCleanupDueAt } from "@/services/Payments/robloxAutomation";

const ACTIVE_REVIEW_LOCKS = new Set<string>();
const REVIEW_ACTIONS = ["approve", "reject"] as const;

const asObject = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};

const parseReviewAction = (value: unknown) => {
    if (typeof value !== "string") return null;
    const normalized = value.trim().toLowerCase();
    return REVIEW_ACTIONS.find((entry) => entry === normalized) ?? null;
};

const sendResponse = (
    req: Request,
    res: Response,
    payload: Record<string, unknown>,
    redirectUrl?: string
) => {
    if (redirectUrl && req.accepts("html") && !req.accepts("json")) {
        return res.redirect(redirectUrl);
    }
    return res.json(payload);
};

const appendCaseRobuxReview = async (input: {
    caseId: string;
    reviewerId: string;
    approved: boolean;
    note?: string | null;
    transactionId: string;
    amountUsd?: number | null;
}) => {
    const caseRecord = await Prisma.middlemanCase.findUnique({
        where: { id: input.caseId },
    });
    if (!caseRecord) return null;
    const caseUrl = `${Configuration.webApp.baseUrl.replace(/\/+$/, "")}/cases/${input.caseId}#payments`;
    const nextPaymentStatus = input.approved
        ? "ROBUX_REQUEST_APPROVED"
        : "ROBUX_REQUEST_REJECTED";
    await Prisma.$transaction([
        Prisma.middlemanCase.update({
            where: { id: input.caseId },
            data: { paymentStatus: nextPaymentStatus },
        }),
        Prisma.middlemanMessage.create({
            data: {
                caseId: input.caseId,
                authorId: input.reviewerId,
                authorRole: "MIDDLEMAN",
                content: encodeMiddlemanMessageContent({
                    source: "WEB",
                    text: [
                        input.approved
                            ? "Admin approved the Robux/Gamepass grant request."
                            : "Admin rejected the Robux/Gamepass grant request.",
                        input.amountUsd
                            ? `Amount: $${input.amountUsd.toFixed(2)}`
                            : null,
                        input.note ? `Review note: ${input.note}` : null,
                        `Transaction: ${input.transactionId}`,
                    ]
                        .filter(Boolean)
                        .join("\n"),
                }),
            },
        }),
    ]);
    await Promise.all(
        Array.from(new Set([caseRecord.clientId, caseRecord.developerId]))
            .filter(Boolean)
            .map((userId) =>
                createUserNotification({
                    userId,
                    actorId: input.reviewerId,
                    kind: input.approved
                        ? "CASE_ROBUX_APPROVED"
                        : "CASE_ROBUX_REJECTED",
                    title: input.approved
                        ? "Robux request approved"
                        : "Robux request rejected",
                    body: input.approved
                        ? "A case Robux/Gamepass grant request was approved."
                        : "A case Robux/Gamepass grant request was rejected.",
                    targetHref: caseUrl,
                    metadata: {
                        relatedEntityType: "case",
                        relatedEntityId: input.caseId,
                        transactionId: input.transactionId,
                    },
                    dm: true,
                })
            )
    );
    return caseUrl;
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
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
            error: "Missing Robux payment review id.",
        });
    }

    const action = parseReviewAction(req.body?.action);
    if (!action) {
        return res.status(400).json({
            success: false,
            error: "Invalid action.",
        });
    }
    const note =
        typeof req.body?.note === "string"
            ? req.body.note.trim().slice(0, 1000)
            : "";
    if (action === "reject" && note.length < 4) {
        return res.status(400).json({
            success: false,
            error: "Add a short review note when rejecting.",
        });
    }

    if (ACTIVE_REVIEW_LOCKS.has(id)) {
        return res.status(429).json({
            success: false,
            error: "This Robux payment is already being reviewed.",
        });
    }
    ACTIVE_REVIEW_LOCKS.add(id);

    try {
        const transaction = await Prisma.paymentTransaction.findUnique({
            where: { id },
        });
        if (!transaction || transaction.provider !== "roblox") {
            return res.status(404).json({
                success: false,
                error: "Robux payment review target not found.",
            });
        }
        if (transaction.status !== "pending_review") {
            return res.json({
                success: true,
                duplicate: true,
                status: transaction.status,
            });
        }

        const metadata = asObject(transaction.metadata);
        const linkedOrderId =
            typeof metadata.orderId === "string" ? metadata.orderId.trim() : "";

        const syncLinkedOrder = async (status: string, extra: Record<string, unknown>) => {
            if (!linkedOrderId.length || linkedOrderId === transaction.providerId) return;
            await Prisma.paymentTransaction
                .update({
                    where: { providerId: linkedOrderId },
                    data: {
                        status,
                        metadata: {
                            ...asObject(
                                (
                                    await Prisma.paymentTransaction
                                        .findUnique({
                                            where: { providerId: linkedOrderId },
                                            select: { metadata: true },
                                        })
                                        .catch(() => null)
                                )?.metadata
                            ),
                            reconciledTo: transaction.id,
                            reviewedAt: new Date().toISOString(),
                            reviewedBy: session.user.id,
                            reviewNote: note || null,
                            ...extra,
                        },
                    },
                })
                .catch(() => null);
        };

        if (action === "reject") {
            const rejected = await Prisma.paymentTransaction.update({
                where: { id: transaction.id },
                data: {
                    status: "failed",
                    metadata: {
                        ...metadata,
                        reviewDecision: "reject",
                        reviewedAt: new Date().toISOString(),
                        reviewedBy: session.user.id,
                        reviewNote: note || null,
                    },
                },
            });
            await syncLinkedOrder("failed", {
                reviewDecision: "reject",
                reviewNote: note || null,
            });
            const caseId =
                typeof metadata.caseId === "string" ? metadata.caseId.trim() : "";
            const redirectUrl = caseId
                ? await appendCaseRobuxReview({
                      caseId,
                      reviewerId: session.user.id,
                      approved: false,
                      note,
                      transactionId: rejected.id,
                      amountUsd: rejected.amountUsd,
                  })
                : null;
            return sendResponse(req, res, {
                success: true,
                status: rejected.status,
                transactionId: rejected.id,
            }, redirectUrl ?? undefined);
        }

        if (transaction.type === "vintokens") {
            const tokens = transaction.vinTokens ?? 0;
            if (!Number.isFinite(tokens) || tokens <= 0) {
                return res.status(400).json({
                    success: false,
                    error: "Missing VinToken amount on this transaction.",
                });
            }
            const result = await creditVinTokens(transaction.userId, tokens);
            const approved = await Prisma.paymentTransaction.update({
                where: { id: transaction.id },
                data: {
                    status: "completed",
                    metadata: {
                        ...metadata,
                        reviewDecision: "approve",
                        reviewedAt: new Date().toISOString(),
                        reviewedBy: session.user.id,
                        reviewNote: note || null,
                        creditedVinTokens: tokens,
                        balanceAfter: result.vinTokens,
                    },
                },
            });
            await syncLinkedOrder("completed", {
                reviewDecision: "approve",
                creditedVinTokens: tokens,
                balanceAfter: result.vinTokens,
            });
            return res.json({
                success: true,
                status: approved.status,
                transactionId: approved.id,
                vinTokensAdded: tokens,
            });
        }

        if (transaction.type === "robux_payout") {
            const source = typeof metadata.source === "string" ? metadata.source : "";
            if (source === "case_robux_gamepass_request") {
                const reviewedAt = new Date();
                const createdGamepassId = Number(metadata.createdGamepassId);
                const cleanupDueAt = Number.isFinite(createdGamepassId)
                    ? getRobloxPayoutCleanupDueAt(reviewedAt).toISOString()
                    : null;
                const approved = await Prisma.paymentTransaction.update({
                    where: { id: transaction.id },
                    data: {
                        status: "completed",
                        metadata: {
                            ...metadata,
                            reviewDecision: "approve",
                            reviewedAt: reviewedAt.toISOString(),
                            reviewedBy: session.user.id,
                            reviewNote: note || null,
                            grantMarkedApproved: true,
                            robloxGamepassCleanupStatus: cleanupDueAt
                                ? "scheduled"
                                : "not_applicable",
                            robloxGamepassCleanupDueAt: cleanupDueAt,
                        },
                    },
                });
                const caseId =
                    typeof metadata.caseId === "string"
                        ? metadata.caseId.trim()
                        : "";
                const redirectUrl = caseId
                    ? await appendCaseRobuxReview({
                          caseId,
                          reviewerId: session.user.id,
                          approved: true,
                          note,
                          transactionId: approved.id,
                          amountUsd: approved.amountUsd,
                      })
                    : null;
                return sendResponse(req, res, {
                    success: true,
                    status: approved.status,
                    transactionId: approved.id,
                }, redirectUrl ?? undefined);
            }

            const amountUsd = Number(transaction.amountUsd ?? 0);
            if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
                return res.status(400).json({
                    success: false,
                    error: "Missing payout amount on this transaction.",
                });
            }

            const approved = await Prisma.$transaction(async (tx) => {
                const profile = await tx.userProfile.findUnique({
                    where: { discordId: transaction.userId },
                    select: { assetBalanceUsd: true },
                });
                const currentBalance = profile?.assetBalanceUsd ?? 0;
                if (currentBalance < amountUsd) {
                    throw new Error("User balance is lower than requested payout.");
                }
                await tx.userProfile.update({
                    where: { discordId: transaction.userId },
                    data: {
                        assetBalanceUsd: {
                            decrement: amountUsd,
                        },
                    },
                });
                return tx.paymentTransaction.update({
                    where: { id: transaction.id },
                    data: {
                        status: "completed",
                        metadata: {
                            ...metadata,
                            reviewDecision: "approve",
                            reviewedAt: new Date().toISOString(),
                            reviewedBy: session.user.id,
                            reviewNote: note || null,
                            payoutReleased: true,
                        },
                    },
                });
            });

            await syncLinkedOrder("completed", {
                reviewDecision: "approve",
                payoutReleased: true,
            });
            return res.json({
                success: true,
                status: approved.status,
                transactionId: approved.id,
            });
        }

        return res.status(400).json({
            success: false,
            error: "Unsupported Robux review transaction type.",
        });
    } catch (error: any) {
        console.error("Failed to review Robux payment:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Failed to review Robux payment.",
        });
    } finally {
        ACTIVE_REVIEW_LOCKS.delete(id);
    }
}
