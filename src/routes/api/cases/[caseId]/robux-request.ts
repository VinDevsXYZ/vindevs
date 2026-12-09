import type { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import { sanitizeUserText } from "@/utils/textFilter";
import { encodeMiddlemanMessageContent } from "@/services/MiddlemanService/messagePayload";
import { createUserNotification } from "@/services/UserNotificationService";
import Configuration from "@/Configuration";
import { computeGamepassPriceForTargetUsd } from "@/services/MiddlemanService/payout";
import { resolveCaseFeePercent } from "@/services/MiddlemanService/policy";
import {
    ROBLOX_PAYOUT_UNIVERSE_ID,
    configureRobloxGamepassForPayout,
    getRobloxAutomationStatus,
} from "@/services/Payments/robloxAutomation";

const parseAmount = (value: unknown) => {
    const raw = typeof value === "string" ? value.replace(/,/g, "").trim() : "";
    const amount = Number(raw);
    return Number.isFinite(amount) && amount > 0 ? amount : null;
};

const clean = (value: unknown, limit = 300) =>
    sanitizeUserText(typeof value === "string" ? value : "").trim().slice(0, limit);

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const caseId = typeof req.params.caseId === "string" ? req.params.caseId.trim() : "";
    const amount = parseAmount(req.body?.amount);
    const milestone = clean(req.body?.milestone, 160);
    const reason = clean(req.body?.reason, 800);

    if (!caseId || !amount || reason.length < 8) {
        return res.status(400).json({
            success: false,
            error: "Amount and reason are required.",
        });
    }

    const caseRecord = await Prisma.middlemanCase.findFirst({
        where: {
            id: caseId,
            OR: [
                { requesterId: session.user.id },
                { clientId: session.user.id },
                { developerId: session.user.id },
            ],
        },
    });
    if (!caseRecord) {
        return res.status(404).json({
            success: false,
            error: "Case not found or access denied.",
        });
    }

    const developerProfile = await Prisma.userProfile.findUnique({
        where: { discordId: caseRecord.developerId },
        select: { robloxId: true },
    });
    const robloxUserId = developerProfile?.robloxId?.trim() ?? "";
    if (!robloxUserId) {
        return res.status(409).json({
            success: false,
            error: "The developer must verify a Roblox account before requesting Robux payment.",
        });
    }

    const providerId = `case-robux-${caseId}-${randomUUID()}`;
    const caseUrl = `${Configuration.webApp.baseUrl.replace(/\/+$/, "")}/cases/${caseId}#payments`;
    const authorRole =
        session.user.id === caseRecord.developerId ? "DEVELOPER" : "CLIENT";
    // A managed VinDevs Teams project was quoted at the managed rate, so the
    // gamepass has to be sized at that rate too. Resolved in memory off the
    // loaded record (the column is absent on legacy rows).
    const payoutQuote = computeGamepassPriceForTargetUsd({
        targetUsd: amount,
        vinDevsFeePercent: resolveCaseFeePercent(caseRecord),
    });
    const automationStatus = await getRobloxAutomationStatus();
    const automationResult =
        automationStatus.automationReady &&
        automationStatus.liveAutomationEnabled
            ? await configureRobloxGamepassForPayout({
                  universeId: ROBLOX_PAYOUT_UNIVERSE_ID,
                  name: `VinDevs payout ${caseId.slice(0, 8)}`,
                  priceRobux: payoutQuote.grossRobux,
                  description: `Protected payout for case ${caseId}`,
              }).catch((error: any) => ({
                  ok: false as const,
                  mode: "error" as const,
                  reason: error?.message ?? "Roblox gamepass configuration failed.",
              }))
            : null;
    const automationSummary = automationResult
        ? {
              ok: automationResult.ok,
              mode: automationResult.mode,
              reason: "reason" in automationResult ? automationResult.reason : null,
          }
        : null;

    const transaction = await Prisma.$transaction(async (tx) => {
        const created = await tx.paymentTransaction.create({
            data: {
                provider: "roblox",
                providerId,
                userId: caseRecord.developerId,
                type: "robux_payout",
                status: "pending_review",
                amountUsd: amount,
                metadata: {
                    source: "case_robux_gamepass_request",
                    caseId,
                    developerId: caseRecord.developerId,
                    clientId: caseRecord.clientId,
                    requestedBy: session.user.id,
                    amount,
                    robloxUserId,
                    fixedUniverseId: ROBLOX_PAYOUT_UNIVERSE_ID,
                    createdGamepassId:
                        automationResult?.ok && "gamePassId" in automationResult
                            ? automationResult.gamePassId
                            : null,
                    reason,
                    milestone: milestone || null,
                    reviewStatus: automationResult?.ok
                        ? "Gamepass Created"
                        : "Protected Payout Pending",
                    requiredGamepassRobux: payoutQuote.grossRobux,
                    payoutBreakdown: payoutQuote.breakdown,
                    automation: {
                        configured: automationStatus.configured,
                        enabled: automationStatus.enabled,
                        liveAutomationEnabled: automationStatus.liveAutomationEnabled,
                        automationReady: automationStatus.automationReady,
                        permissionSnapshot: automationStatus.permissionSnapshot,
                        result: automationSummary,
                    },
                },
            },
        });
        await tx.middlemanCase.update({
            where: { id: caseId },
            data: {
                paymentMethod: "Robux/Gamepass Request",
                paymentStatus: automationResult?.ok
                    ? "ROBUX_GAMEPASS_CONFIGURED"
                    : "ROBUX_PAYOUT_PENDING",
                paymentAmountUsd: amount,
            },
        });
        await tx.middlemanMessage.create({
            data: {
                caseId,
                authorId: session.user.id,
                authorRole,
                content: encodeMiddlemanMessageContent({
                    source: "WEB",
                    text: [
                        "Robux/Gamepass protected payout requested.",
                        `Amount: $${amount.toFixed(2)}`,
                        `Required gamepass price: ${payoutQuote.grossRobux.toLocaleString("en-US")} R$`,
                        `Developer net estimate: $${payoutQuote.breakdown.netUsd.toFixed(2)}`,
                        `Roblox user ID: ${robloxUserId}`,
                        automationResult?.ok
                            ? "Automation: New gamepass created."
                            : `Automation: ${automationResult?.reason ?? "Awaiting encrypted credential / live automation gate."}`,
                        milestone ? `Related milestone/delivery: ${milestone}` : null,
                        `Reason: ${reason}`,
                    ]
                        .filter(Boolean)
                        .join("\n"),
                }),
            },
        });
        return created;
    });

    await Promise.all(
        Array.from(new Set([caseRecord.clientId, caseRecord.developerId]))
            .filter((userId) => userId !== session.user.id)
            .map((userId) =>
                createUserNotification({
                    userId,
                    actorId: session.user.id,
                    kind: "CASE_PAYMENT_REQUESTED",
                    title: "Robux/Gamepass request submitted",
                    body: "A protected payout request was added to the case.",
                    targetHref: caseUrl,
                    metadata: {
                        relatedEntityType: "case",
                        relatedEntityId: caseId,
                        transactionId: transaction.id,
                    },
                    dm: true,
                })
            )
    );

    if (req.accepts("html") && !req.accepts("json")) {
        return res.redirect(caseUrl);
    }
    return res.json({
        success: true,
        status: automationResult?.ok ? "Gamepass Configured" : "Protected Payout Pending",
        transactionId: transaction.id,
        requiredGamepassRobux: payoutQuote.grossRobux,
        payoutBreakdown: payoutQuote.breakdown,
        automation: automationSummary,
        caseUrl,
    });
}
