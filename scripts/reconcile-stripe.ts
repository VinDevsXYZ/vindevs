/**
 * Stripe -> ledger reconciliation report.
 *
 * Answers the question the revenue dashboard cannot: what did Stripe actually
 * collect, and does every cent of it map to exactly one thing this platform
 * recorded? A dashboard reading $0 while Stripe has taken money is not a
 * revenue problem, it is a reporting failure, and it hides real liabilities:
 * duplicate charges, paid-but-unfulfilled orders, and seller principal that was
 * collected but never owed out.
 *
 * READ-ONLY by default. It calls the Stripe API and reads the local ledger; it
 * writes nothing and never moves money. `--fulfill` is the one exception: it
 * records payments Stripe already took (idempotent, no transfer occurs).
 * Refunds are deliberately NOT automated, choosing which charge to refund is a
 * human decision.
 *
 * Usage:
 *   bun scripts/reconcile-stripe.ts                 # last 30 days
 *   bun scripts/reconcile-stripe.ts --days 120      # wider window
 *   bun scripts/reconcile-stripe.ts --json          # machine-readable
 *   bun scripts/reconcile-stripe.ts --fulfill       # settle missed payments
 *
 * Run with the server stopped if you pass --fulfill, so the sweep and this
 * process do not write the same shards concurrently.
 */

import process from "node:process";

const args = process.argv.slice(2);
const readFlagValue = (name: string) => {
    const index = args.indexOf(name);
    if (index === -1) return null;
    return args[index + 1] ?? null;
};

const lookbackDays = Number(readFlagValue("--days") ?? 30);
const asJson = args.includes("--json");
const shouldFulfill = args.includes("--fulfill");

if (!Number.isFinite(lookbackDays) || lookbackDays <= 0) {
    console.error("--days must be a positive number.");
    process.exit(1);
}

const {
    isStripeConfigured,
    listStripeCheckoutSessionsSince,
    retrieveStripePaymentIntent,
} = await import("../src/services/Payments/stripe");
const { Prisma } = await import("../src/utils/prisma");

if (!isStripeConfigured()) {
    console.error(
        "STRIPE_SECRET_KEY is not set, so there is nothing to reconcile against.",
    );
    process.exit(1);
}

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const sinceMs = Date.now() - lookbackDays * 24 * 60 * 60 * 1000;

const sessions = await listStripeCheckoutSessionsSince(sinceMs);

type Row = {
    sessionId: string;
    created: string;
    status: string;
    paymentStatus: string;
    amountCents: number;
    type: string | null;
    caseId: string | null;
    payer: string | null;
    ledgerStatus: string | null;
    processingFeeCents: number | null;
};

const rows: Row[] = [];

for (const session of sessions) {
    const paid =
        session.payment_status === "paid" ||
        session.payment_status === "no_payment_required";

    const ledger = await Prisma.paymentTransaction.findUnique({
        where: { providerId: session.id },
    });

    // Only paid sessions have a processing fee worth resolving, and each lookup
    // is an API call, so unpaid sessions are left alone.
    let processingFeeCents: number | null = null;
    if (paid && typeof session.payment_intent === "string") {
        try {
            const intent = await retrieveStripePaymentIntent(
                session.payment_intent,
            );
            const charge = intent.latest_charge;
            if (charge && typeof charge !== "string") {
                const balanceTx = charge.balance_transaction;
                if (balanceTx && typeof balanceTx !== "string") {
                    processingFeeCents = balanceTx.fee ?? null;
                }
            }
        } catch {
            processingFeeCents = null;
        }
    }

    rows.push({
        sessionId: session.id,
        created: new Date((session.created ?? 0) * 1000).toISOString(),
        status: session.status ?? "unknown",
        paymentStatus: session.payment_status ?? "unknown",
        amountCents: session.amount_total ?? 0,
        type:
            typeof session.metadata?.type === "string"
                ? session.metadata.type
                : null,
        caseId:
            typeof session.metadata?.caseId === "string"
                ? session.metadata.caseId
                : null,
        payer:
            typeof session.metadata?.userId === "string"
                ? session.metadata.userId
                : (session.client_reference_id ?? null),
        ledgerStatus: ledger?.status ?? null,
        processingFeeCents,
    });
}

const paidRows = rows.filter(
    (row) => row.paymentStatus === "paid" || row.paymentStatus === "no_payment_required",
);
// A zero-dollar session is not revenue and must never inflate GTV.
const positivePaid = paidRows.filter((row) => row.amountCents > 0);

const unfulfilled = positivePaid.filter((row) => row.ledgerStatus !== "completed");

const duplicatesByCase = new Map<string, Row[]>();
for (const row of positivePaid) {
    if (!row.caseId) continue;
    duplicatesByCase.set(row.caseId, [
        ...(duplicatesByCase.get(row.caseId) ?? []),
        row,
    ]);
}
const duplicateCases = [...duplicatesByCase.entries()].filter(
    ([, group]) => group.length > 1,
);

const gtvCents = positivePaid.reduce((sum, row) => sum + row.amountCents, 0);
const processingCents = positivePaid.reduce(
    (sum, row) => sum + (row.processingFeeCents ?? 0),
    0,
);
const processingKnown = positivePaid.every(
    (row) => row.processingFeeCents !== null,
);

// Platform fee is only meaningful where the charge carried a disclosed fee.
// Everything else is seller principal or product revenue, and conflating them
// is exactly how "GTV" gets mistaken for earnings.
const feeCarryingCents = positivePaid
    .filter((row) => row.type === "middleman")
    .reduce((sum, row) => sum + row.amountCents, 0);

const report = {
    windowDays: lookbackDays,
    sessionsScanned: rows.length,
    paidSessions: paidRows.length,
    positiveDollarPaidSessions: positivePaid.length,
    uniquePayers: new Set(positivePaid.map((row) => row.payer).filter(Boolean)).size,
    openUnpaid: rows.filter((row) => row.status === "open").length,
    expiredUnpaid: rows.filter((row) => row.status === "expired").length,
    gtv: usd(gtvCents),
    protectedDealGrossCharged: usd(feeCarryingCents),
    stripeProcessingFees: processingKnown ? usd(processingCents) : "unavailable",
    paidButUnfulfilled: unfulfilled.map((row) => ({
        sessionId: row.sessionId,
        created: row.created,
        amount: usd(row.amountCents),
        type: row.type,
        caseId: row.caseId,
        ledgerStatus: row.ledgerStatus ?? "no ledger row",
    })),
    duplicateChargesPerCase: duplicateCases.map(([caseId, group]) => ({
        caseId,
        charges: group.length,
        total: usd(group.reduce((sum, row) => sum + row.amountCents, 0)),
        sessionIds: group.map((row) => row.sessionId),
    })),
};

if (asJson) {
    console.log(JSON.stringify(report, null, 2));
} else {
    console.log(`\nStripe reconciliation, last ${lookbackDays} days\n`);
    console.log(`  Sessions scanned          ${report.sessionsScanned}`);
    console.log(`  Paid sessions             ${report.paidSessions}`);
    console.log(`  Paid (> $0)               ${report.positiveDollarPaidSessions}`);
    console.log(`  Unique payers             ${report.uniquePayers}`);
    console.log(`  Open unpaid               ${report.openUnpaid}`);
    console.log(`  Expired unpaid            ${report.expiredUnpaid}`);
    console.log("");
    console.log(`  Customer funds (GTV)      ${report.gtv}`);
    console.log(`  Of which protected deals  ${report.protectedDealGrossCharged}`);
    console.log(`  Stripe processing fees    ${report.stripeProcessingFees}`);
    console.log("");
    console.log(
        "  NOTE: GTV is not revenue. It includes seller principal that is owed out.",
    );

    if (report.paidButUnfulfilled.length) {
        console.log(
            `\n  !! PAID BUT UNFULFILLED (${report.paidButUnfulfilled.length}), money taken, nothing delivered:`,
        );
        for (const item of report.paidButUnfulfilled) {
            console.log(
                `     ${item.sessionId}  ${item.amount}  ${item.type ?? "?"}  case=${item.caseId ?? "-"}  ledger=${item.ledgerStatus}`,
            );
        }
        console.log("\n     Settle these with: bun scripts/reconcile-stripe.ts --fulfill");
    } else {
        console.log("\n  Every paid session maps to a completed ledger row.");
    }

    if (report.duplicateChargesPerCase.length) {
        console.log(
            `\n  !! DUPLICATE CHARGES (${report.duplicateChargesPerCase.length} case(s)), refund liability:`,
        );
        for (const item of report.duplicateChargesPerCase) {
            console.log(
                `     case ${item.caseId}: ${item.charges} charges totalling ${item.total}`,
            );
            for (const id of item.sessionIds) console.log(`       - ${id}`);
        }
        console.log(
            "\n     Refunds are NOT automated. Decide which charge to refund, then issue it\n" +
                "     from the Stripe dashboard.",
        );
    } else {
        console.log("\n  No case has more than one paid session.");
    }
    console.log("");
}

if (shouldFulfill) {
    const { recoverUnfulfilledStripePayments } = await import(
        "../src/services/Payments/stripeRecovery"
    );
    const result = await recoverUnfulfilledStripePayments({
        lookbackDays,
        reason: "reconcile-script",
    });
    console.log(
        `Recovery: ${result.recovered} fulfilled, ${result.failed} failed, ${result.alreadyRecorded} already recorded.`,
    );
    if (result.recoveredSessionIds.length) {
        for (const id of result.recoveredSessionIds) console.log(`  recovered ${id}`);
    }
}

process.exit(0);
