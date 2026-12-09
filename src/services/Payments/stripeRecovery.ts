import type Stripe from "stripe";
import { Prisma } from "@/utils/prisma";
import {
    isStripeConfigured,
    listStripeCheckoutSessionsSince,
} from "./stripe";
import { fulfillStripeCheckoutSession } from "./stripeFulfillment";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { componentsV2Payload } from "@/utils/discordComponentsV2";
import { logError, logInfo, logWarn } from "@/utils/logger";

/**
 * Stripe -> ledger recovery.
 *
 * Webhook delivery is not a guarantee. It can be unconfigured, pointed at the
 * wrong URL, signed with the wrong secret, or simply down while Stripe gives up
 * retrying. When that happens the customer is charged and nothing on this side
 * moves, the case still reads "awaiting payment", so a second payment link
 * gets issued and the same buyer pays twice. That has already happened here.
 *
 * This sweep closes the loop by treating Stripe as the source of truth: it
 * lists sessions Stripe considers paid, finds the ones this deployment never
 * fulfilled, and fulfills them. `fulfillStripeCheckoutSession` is idempotent,
 * so a session the webhook already handled is a no-op.
 *
 * It never moves money: it only records payments that were already taken.
 */

const DEFAULT_LOOKBACK_DAYS = 30;

export type StripeRecoveryOutcome = {
    scanned: number;
    paid: number;
    alreadyRecorded: number;
    recovered: number;
    failed: number;
    skipped: number;
    recoveredSessionIds: string[];
    failedSessionIds: string[];
};

const isPaid = (session: Stripe.Checkout.Session) =>
    session.payment_status === "paid" ||
    session.payment_status === "no_payment_required";

/**
 * Find and fulfill payments Stripe accepted but this deployment never recorded.
 *
 * `dryRun` reports what would be recovered without writing anything, which is
 * the safe way to inspect production before letting the sweep act.
 */
export const recoverUnfulfilledStripePayments = async ({
    lookbackDays = DEFAULT_LOOKBACK_DAYS,
    dryRun = false,
    reason = "sweep",
}: {
    lookbackDays?: number;
    dryRun?: boolean;
    reason?: string;
} = {}): Promise<StripeRecoveryOutcome> => {
    const outcome: StripeRecoveryOutcome = {
        scanned: 0,
        paid: 0,
        alreadyRecorded: 0,
        recovered: 0,
        failed: 0,
        skipped: 0,
        recoveredSessionIds: [],
        failedSessionIds: [],
    };

    if (!isStripeConfigured()) {
        logWarn("Stripe recovery skipped: Stripe is not configured");
        return outcome;
    }

    const sinceMs = Date.now() - lookbackDays * 24 * 60 * 60 * 1000;

    let sessions: Stripe.Checkout.Session[];
    try {
        sessions = await listStripeCheckoutSessionsSince(sinceMs, {
            status: "complete",
        });
    } catch (error) {
        logError("Stripe recovery could not list checkout sessions", error);
        return outcome;
    }

    outcome.scanned = sessions.length;

    for (const session of sessions) {
        if (!isPaid(session)) {
            outcome.skipped += 1;
            continue;
        }
        outcome.paid += 1;

        // The ledger row is keyed on the session id, so this is the exact
        // question "did we ever record this payment?".
        const existing = await Prisma.paymentTransaction.findUnique({
            where: { providerId: session.id },
        });
        if (existing?.status === "completed") {
            outcome.alreadyRecorded += 1;
            continue;
        }

        if (dryRun) {
            outcome.recovered += 1;
            outcome.recoveredSessionIds.push(session.id);
            continue;
        }

        try {
            const result = await fulfillStripeCheckoutSession(session);
            if (result.status === "completed") {
                outcome.recovered += 1;
                outcome.recoveredSessionIds.push(session.id);
                logInfo("Stripe recovery fulfilled a missed payment", {
                    sessionId: session.id,
                    reason,
                    amountTotal: session.amount_total,
                    type: session.metadata?.type ?? null,
                    caseId: session.metadata?.caseId ?? null,
                });
            } else if (result.status === "failed") {
                outcome.failed += 1;
                outcome.failedSessionIds.push(session.id);
            } else {
                outcome.skipped += 1;
            }
        } catch (error) {
            outcome.failed += 1;
            outcome.failedSessionIds.push(session.id);
            logError("Stripe recovery failed for session", error, {
                sessionId: session.id,
            });
        }
    }

    // Recovering anything means the webhook is not doing its job. That is worth
    // waking someone up for, because the same gap also produces double charges.
    if (!dryRun && (outcome.recovered > 0 || outcome.failed > 0)) {
        await sendStaffLog(
            "ops",
            componentsV2Payload({
                title: "Stripe reconciliation recovered unfulfilled payments",
                text: [
                    `Recovered: ${outcome.recovered}`,
                    `Failed: ${outcome.failed}`,
                    `Paid sessions scanned: ${outcome.paid}`,
                    "",
                    "Payments were collected by Stripe but never fulfilled here.",
                    "This normally means webhook delivery is broken, check that",
                    "STRIPE_WEBHOOK_SECRET is the endpoint's whsec_ signing secret.",
                ].join("\n"),
                accentColor: 0xff6b6b,
            })
        ).catch(() => null);
    }

    logInfo("Stripe recovery sweep complete", { ...outcome, reason, dryRun });
    return outcome;
};

/**
 * Paid sessions that map to the same protected-deal case.
 *
 * One case must be funded exactly once. More than one paid session against a
 * single case is a duplicate charge and a refund liability, so it is reported
 * rather than silently reconciled, deciding which charge to refund is a human
 * call, not an automated one.
 */
export type DuplicateCaseCharge = {
    caseId: string;
    sessionIds: string[];
    totalUsd: number;
};

export const findDuplicateCaseCharges = async ({
    lookbackDays = 120,
}: { lookbackDays?: number } = {}): Promise<DuplicateCaseCharge[]> => {
    if (!isStripeConfigured()) return [];

    const sinceMs = Date.now() - lookbackDays * 24 * 60 * 60 * 1000;
    let sessions: Stripe.Checkout.Session[];
    try {
        sessions = await listStripeCheckoutSessionsSince(sinceMs, {
            status: "complete",
        });
    } catch (error) {
        logError("Duplicate-charge scan could not list sessions", error);
        return [];
    }

    const byCase = new Map<string, { sessionIds: string[]; totalCents: number }>();
    for (const session of sessions) {
        if (!isPaid(session)) continue;
        const caseId = session.metadata?.caseId;
        if (typeof caseId !== "string" || !caseId) continue;
        const entry = byCase.get(caseId) ?? { sessionIds: [], totalCents: 0 };
        entry.sessionIds.push(session.id);
        entry.totalCents += session.amount_total ?? 0;
        byCase.set(caseId, entry);
    }

    return [...byCase.entries()]
        .filter(([, entry]) => entry.sessionIds.length > 1)
        .map(([caseId, entry]) => ({
            caseId,
            sessionIds: entry.sessionIds,
            totalUsd: Number((entry.totalCents / 100).toFixed(2)),
        }));
};
