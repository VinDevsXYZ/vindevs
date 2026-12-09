// The exceptions dashboard keeps the Stripe and VinDB read paths together.
import { Prisma } from "@/utils/prisma";
import {
    isStripeConfigured,
    listStripeCheckoutSessionsSince,
} from "@/services/Payments/stripe";
import { listOpenClawbacks } from "@/services/Payments/stripeRefunds";
import { listOfferAvailability } from "@/services/Payments/offerAvailability";
import { checkStripeConfigHealth } from "@/services/Payments/configHealth";
import type { StaffDepartmentKey } from "@/services/StaffService/definitions";

const LOOKBACK_DAYS = 60;

const PAYMENTS_STAFF_DEPARTMENTS: StaffDepartmentKey[] = [
    "marketplace",
    "administration",
];

import type { ViewContext, ViewResult } from "../_types";
import { resolveStaffView, staffShell } from "./_staff";

const readPaymentQueues = async () => {
    const configIssues = checkStripeConfigHealth();

    // --- Stripe-derived queues (authoritative). On failure the queues render
    // as unavailable, never as empty. -----------------------------------------
    let stripeAvailable = false;
    const paidUnfulfilled: Array<{
        sessionId: string;
        amountCents: number;
        type: string;
        caseId: string | null;
        created: Date;
        ledgerStatus: string;
    }> = [];
    let duplicateCases: Array<{
        caseId: string;
        count: number;
        totalCents: number;
        sessionIds: string[];
    }> = [];

    if (isStripeConfigured()) {
        try {
            const sinceMs = Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000;
            const sessions = await listStripeCheckoutSessionsSince(sinceMs, {
                status: "complete",
            });
            const paid = sessions.filter(
                (session) =>
                    (session.payment_status === "paid" ||
                        session.payment_status === "no_payment_required") &&
                    (session.amount_total ?? 0) > 0,
            );

            for (const session of paid) {
                const ledger = await Prisma.paymentTransaction.findUnique({
                    where: { providerId: session.id },
                });
                if (ledger?.status !== "completed") {
                    paidUnfulfilled.push({
                        sessionId: session.id,
                        amountCents: session.amount_total ?? 0,
                        type:
                            typeof session.metadata?.type === "string"
                                ? session.metadata.type
                                : "unknown",
                        caseId:
                            typeof session.metadata?.caseId === "string"
                                ? session.metadata.caseId
                                : null,
                        created: new Date((session.created ?? 0) * 1000),
                        ledgerStatus: ledger?.status ?? "no ledger row",
                    });
                }
            }

            const byCase = new Map<
                string,
                { count: number; totalCents: number; sessionIds: string[] }
            >();
            for (const session of paid) {
                const caseId = session.metadata?.caseId;
                if (typeof caseId !== "string" || !caseId) continue;
                const entry =
                    byCase.get(caseId) ??
                    ({ count: 0, totalCents: 0, sessionIds: [] } as {
                        count: number;
                        totalCents: number;
                        sessionIds: string[];
                    });
                entry.count += 1;
                entry.totalCents += session.amount_total ?? 0;
                entry.sessionIds.push(session.id);
                byCase.set(caseId, entry);
            }
            duplicateCases = [...byCase.entries()]
                .filter(([, entry]) => entry.count > 1)
                .map(([caseId, entry]) => ({ caseId, ...entry }));

            stripeAvailable = true;
        } catch {
            stripeAvailable = false;
        }
    }

    // --- Local queues ---------------------------------------------------------
    const clawbacks = await listOpenClawbacks().catch(() => null);

    const processingPayouts = await Prisma.sellerPayout
        .findMany({
            where: { status: "PROCESSING" },
            orderBy: { createdAt: "asc" },
            take: 100,
        })
        .catch(() => null);

    const recordedRefundRows = await Prisma.paymentRefund
        .findMany({
            where: { status: "RECORDED" },
            orderBy: { createdAt: "asc" },
            take: 100,
        })
        .catch(() => null);

    const pausedOffers = listOfferAvailability().filter(
        (offer) => !offer.sellable,
    );

    return {
        configIssues,
        lookbackDays: LOOKBACK_DAYS,
        stripeAvailable,
        paidUnfulfilled: stripeAvailable
            ? paidUnfulfilled.map(({ sessionId, ...row }) => ({
                  ...row,
                  sessionIdPrefix: sessionId.slice(0, 28),
              }))
            : [],
        duplicateCases: stripeAvailable ? duplicateCases : [],
        clawbacks:
            clawbacks?.map(
                ({ id, providerRefundId, caseId, amountUsd, createdAt }) => ({
                    id: providerRefundId ?? id,
                    caseId,
                    amountUsd,
                    createdAt,
                }),
            ) ?? null,
        processingPayouts:
            processingPayouts?.map(
                ({ payeeId, amountUsd, source, createdAt }) => ({
                    payeeId,
                    amountUsd,
                    source,
                    createdAt,
                }),
            ) ?? null,
        recordedRefundRows:
            recordedRefundRows?.map(
                ({ caseId, amountUsd, reason, createdAt }) => ({
                    caseId,
                    amountUsd,
                    reason,
                    createdAt,
                }),
            ) ?? null,
        pausedOffers: pausedOffers.map(
            ({ offer, reason, unpauseRequires }) => ({
                offer,
                reason,
                unpauseRequires,
            }),
        ),
    };
};

export type StaffPaymentsData = Awaited<ReturnType<typeof readPaymentQueues>>;

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<StaffPaymentsData>> => {
    const guard = await resolveStaffView(ctx, {
        departments: PAYMENTS_STAFF_DEPARTMENTS,
        next: "/staff/payments",
    });
    if (!guard.ok) return guard.result;

    return {
        kind: "view",
        envelope: {
            shell: {
                ...staffShell(ctx, guard.context, "Payments, exceptions", {
                    navActive: "/staff/payments",
                    description:
                        "Paid-but-unfulfilled, duplicate charges, refund clawbacks, processing payouts.",
                }),
                seo: { robots: "noindex, nofollow" },
            },
            data: await readPaymentQueues(),
        },
    };
};
