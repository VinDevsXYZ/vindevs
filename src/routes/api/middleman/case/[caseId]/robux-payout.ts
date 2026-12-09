import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import Configuration from "@/Configuration";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import {
    computeRobuxPayout,
    computeGamepassPriceForTargetUsd,
    formatRobux,
    formatPayoutUsd,
} from "@/services/MiddlemanService/payout";
import {
    ROBLOX_PAYOUT_UNIVERSE_ID,
    configureRobloxGamepassForPayout,
    getRobloxAutomationStatus,
} from "@/services/Payments/robloxAutomation";
import { resolveCaseFeePercent } from "@/services/MiddlemanService/policy";
import { listMilestones, summarizeMilestones } from "@/services/MiddlemanService/milestones";
import { encodeMiddlemanMessageContent } from "@/services/MiddlemanService/messagePayload";
import {
    broadcastMiddlemanMessage,
    resolveMiddlemanAuthorRole,
} from "@/services/MiddlemanService/messaging";

const formatUsd = (value: number | null | undefined) =>
    typeof value === "number" && Number.isFinite(value)
        ? `$${value.toLocaleString("en-US", { minimumFractionDigits: value % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
        : "Not set";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const caseId = req.params.caseId;
    if (!caseId) {
        return res.status(400).json({ success: false, error: "Missing caseId." });
    }
    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({ success: false, error: access.error });
    }
    // The client funds the deal; admins can also trigger a payout.
    if (!access.roles.isClient && !access.roles.isAdmin) {
        return res.status(403).json({
            success: false,
            error: "Only the client or an admin can start a Robux payout.",
        });
    }

    // A managed VinDevs Teams project was quoted at the managed rate, so both the
    // gamepass sizing and the payout breakdown use that rate. Resolved in memory
    // off the loaded record (the column is absent on legacy rows).
    const caseFeePercent = resolveCaseFeePercent(access.caseRecord);

    // Size the gamepass: milestone Robux if set, else reverse from the deal USD.
    const milestones = await listMilestones(caseId);
    const summary = summarizeMilestones(milestones);
    const robuxFromMilestones = milestones.reduce((sum, m) => sum + (m.amountRobux ?? 0), 0);
    const targetUsd =
        access.caseRecord.paymentAmountUsd ?? (summary.fundedUsd || summary.releasedUsd) ?? 0;
    const grossRobux =
        robuxFromMilestones > 0
            ? robuxFromMilestones
            : computeGamepassPriceForTargetUsd({
                  targetUsd,
                  vinDevsFeePercent: caseFeePercent,
              }).grossRobux;

    if (!grossRobux || grossRobux < 1) {
        return res.status(400).json({
            success: false,
            error: "Set a deal value or milestone amount before requesting a Robux payout.",
        });
    }

    const breakdown = computeRobuxPayout({
        grossRobux,
        vinDevsFeePercent: caseFeePercent,
    });
    const status = await getRobloxAutomationStatus().catch(() => null);
    const groupUrl = Configuration.thirdParty.robuxPayments.payoutGroupUrl ?? null;

    const automation =
        status?.automationReady && status.liveAutomationEnabled
            ? await configureRobloxGamepassForPayout({
                  universeId: ROBLOX_PAYOUT_UNIVERSE_ID,
                  name: `VinDevs payout ${caseId.slice(0, 8)}`,
                  priceRobux: grossRobux,
                  description: `Protected payout for VinDevs case ${caseId.slice(0, 10)}. Developer nets ${formatPayoutUsd(breakdown.netUsd)} after Roblox and VinDevs fees.`,
              }).catch((error) => {
                  console.error("Robux payout automation failed:", error);
                  return { ok: false as const, mode: "error" as const, reason: "Automation error." };
              })
            : {
                  ok: false as const,
                  mode: "missing_permission" as const,
                  reason: status?.configured
                      ? "Roblox Open Cloud key is missing required game-pass permissions."
                      : "Roblox automation is not connected yet.",
              };

    const gamePassId = automation.ok ? automation.gamePassId : null;
    const purchaseUrl = gamePassId
        ? `https://www.roblox.com/game-pass/${gamePassId}`
        : groupUrl;

    // Drop a payment card into the case so both sides see the verified payout.
    const facts = [
        { label: "Gamepass charge", value: formatRobux(breakdown.grossRobux) },
        { label: "Roblox tax (30%)", value: `- ${formatRobux(breakdown.robloxFeeRobux)}` },
        { label: "VinDevs fee", value: `- ${formatRobux(breakdown.vinDevsFeeRobux)}` },
        { label: "Developer nets", value: `${formatRobux(breakdown.netRobux)} (${formatPayoutUsd(breakdown.netUsd)})` },
    ];
    const content = encodeMiddlemanMessageContent({
        text: "",
        paymentCard: {
            provider: "Robux / Open Cloud",
            title: automation.ok ? "Gamepass payout ready" : "Robux payout requested",
            subject: automation.ok
                ? `Buy the gamepass to fund this deal. Developer receives ${formatPayoutUsd(breakdown.netUsd)} after fees.`
                : `Payout queued: ${("reason" in automation && automation.reason) || "Roblox automation not connected yet."}`,
            actionLabel: purchaseUrl ? "Open gamepass" : null,
            actionUrl: purchaseUrl,
            facts,
        },
        source: "WEB",
    });

    const authorRole = resolveMiddlemanAuthorRole(access.caseRecord, session.user.id);
    const created = await Prisma.middlemanMessage.create({
        data: { caseId, authorId: session.user.id, authorRole, content },
    });
    await broadcastMiddlemanMessage({
        caseRecord: access.caseRecord,
        authorId: session.user.id,
        authorRole,
        content: automation.ok
            ? "A Robux gamepass payout is ready in the deal room."
            : "A Robux payout was requested and is queued for the VinDevs group.",
        messageId: created.id,
    }).catch(() => undefined);

    return res.json({
        success: true,
        configured: Boolean(status?.automationReady && status?.liveAutomationEnabled),
        automation: { ok: automation.ok, mode: automation.mode, gamePassId },
        purchaseUrl,
        breakdown: {
            grossRobux: breakdown.grossRobux,
            netRobux: breakdown.netRobux,
            netUsd: breakdown.netUsd,
            takeHomePercent: breakdown.takeHomePercent,
        },
        dealValue: formatUsd(targetUsd),
        messageId: created.id,
    });
}
