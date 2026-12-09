// /staff/payments, the money exceptions queue.
//
// Ordered by financial risk, exactly as the commercial spec demands:
//   1. Paid but unfulfilled (money taken, nothing delivered)
//   2. Duplicate charges per case (refund liability)
//   3. Refund clawback exceptions (refund landed after release)
//   4. Payouts processing (approved but no transfer reference yet)
//   5. Recorded refunds not yet completed at the provider
//
// Rules:
//  * Stripe is the authority for 1 and 2, both queues are built from the
//    Stripe API, not from local rows, because local rows are exactly what is
//    missing when fulfillment breaks.
//  * Unavailable data renders as "unavailable", never as 0 or an empty queue.
//    An empty queue is a claim ("nothing is wrong"); it must only be made when
//    the check actually ran.
//  * VinDB: nullable fields are filtered in memory, never in a where clause.

import type { Request, Response } from "express";

import { escapeHtml, renderHero, renderPage, renderSection } from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/staff/payments";
import { respondStaffNonView } from "./_denied";

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

const chip = (label: string, tone: "danger" | "warn" | "ok" | "muted") =>
    `<span class="pay-chip pay-chip--${tone}">${escapeHtml(label)}</span>`;

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return void respondStaffNonView(result, res);
    const { shell, data } = result.envelope;
    const {
        stripeAvailable, configIssues, lookbackDays, paidUnfulfilled,
        duplicateCases, clawbacks, processingPayouts, recordedRefundRows, pausedOffers,
    } = data;

    const configBlock = configIssues.length
        ? `<div class="pay-alert" role="alert">
              <strong>Payment configuration is broken.</strong>
              <ul>${configIssues
                  .map(
                      (issue) =>
                          `<li><code>${escapeHtml(issue.key)}</code>, ${escapeHtml(
                              issue.problem
                          )}<br /><span class="pay-fix">${escapeHtml(issue.fix)}</span></li>`
                  )
                  .join("")}</ul>
           </div>`
        : "";

    const unfulfilledBlock = !stripeAvailable
        ? `<p class="pay-unavailable">Stripe could not be queried, this queue is <strong>unavailable</strong>, not empty.</p>`
        : paidUnfulfilled.length
          ? `<table class="pay-table"><thead><tr>
                <th scope="col">Session</th><th scope="col">Amount</th><th scope="col">Type</th><th scope="col">Case</th><th scope="col">Paid</th><th scope="col">Ledger</th>
             </tr></thead><tbody>${paidUnfulfilled
                 .map(
                     (row) => `<tr>
                        <td><code>${escapeHtml(row.sessionIdPrefix)}…</code></td>
                        <td>${usd(row.amountCents)}</td>
                        <td>${escapeHtml(row.type)}</td>
                        <td>${
                            row.caseId
                                ? `<a href="/cases/${encodeURIComponent(row.caseId)}">${escapeHtml(row.caseId)}</a>`
                                : "—"
                        }</td>
                        <td>${escapeHtml(row.created.toISOString().slice(0, 10))}</td>
                        <td>${chip(row.ledgerStatus, "danger")}</td>
                     </tr>`
                 )
                 .join("")}</tbody></table>
             <p class="pay-hint">Settle with <code>bun scripts/reconcile-stripe.ts --fulfill</code> on the production host, or wait for the 15-minute recovery sweep.</p>`
          : `<p class="pay-clear">Every paid Stripe session in the last ${lookbackDays} days maps to a completed ledger row.</p>`;

    const duplicatesBlock = !stripeAvailable
        ? `<p class="pay-unavailable">Stripe could not be queried, this queue is <strong>unavailable</strong>, not empty.</p>`
        : duplicateCases.length
          ? duplicateCases
                .map(
                    (dup) => `<div class="pay-dup">
                      <strong>Case <a href="/cases/${encodeURIComponent(dup.caseId)}">${escapeHtml(dup.caseId)}</a></strong>
                      ${chip(`${dup.count} charges - ${usd(dup.totalCents)}`, "danger")}
                      <ul>${dup.sessionIds
                          .map((id) => `<li><code>${escapeHtml(id)}</code></li>`)
                          .join("")}</ul>
                      <p class="pay-hint">Keep the charge that funded the deal; refund the rest from the Stripe dashboard. The refund will be recorded here automatically via the webhook.</p>
                   </div>`
                )
                .join("")
          : `<p class="pay-clear">No case has more than one paid session.</p>`;

    const clawbackBlock =
        clawbacks === null
            ? `<p class="pay-unavailable">Refund records could not be read, <strong>unavailable</strong>.</p>`
            : clawbacks.length
              ? `<table class="pay-table"><thead><tr>
                    <th scope="col">Refund</th><th scope="col">Case</th><th scope="col">Amount</th><th scope="col">When</th>
                 </tr></thead><tbody>${clawbacks
                     .map(
                         (row) => `<tr>
                            <td><code>${escapeHtml(row.id)}</code></td>
                            <td>${
                                row.caseId
                                    ? `<a href="/cases/${encodeURIComponent(row.caseId)}">${escapeHtml(row.caseId)}</a>`
                                    : "—"
                            }</td>
                            <td>$${row.amountUsd.toFixed(2)}</td>
                            <td>${escapeHtml(row.createdAt.toISOString().slice(0, 10))}</td>
                         </tr>`
                     )
                     .join("")}</tbody></table>
                 <p class="pay-hint">These refunds landed after the deal was released: the developer's balance was credited from money that has since been returned. Decide the clawback, then resolve the flag.</p>`
              : `<p class="pay-clear">No refund-after-release exceptions.</p>`;

    const payoutsBlock =
        processingPayouts === null
            ? `<p class="pay-unavailable">Payout records could not be read, <strong>unavailable</strong>.</p>`
            : processingPayouts.length
              ? `<table class="pay-table"><thead><tr>
                    <th scope="col">Payee</th><th scope="col">Amount</th><th scope="col">Source</th><th scope="col">Approved</th>
                 </tr></thead><tbody>${processingPayouts
                     .map(
                         (row) => `<tr>
                            <td><code>${escapeHtml(row.payeeId)}</code></td>
                            <td>$${row.amountUsd.toFixed(2)}</td>
                            <td>${escapeHtml(row.source)}</td>
                            <td>${escapeHtml(row.createdAt.toISOString().slice(0, 10))}</td>
                         </tr>`
                     )
                     .join("")}</tbody></table>
                 <p class="pay-hint">Approved but not yet paid. Send the transfer, then mark it paid with the provider reference, <em>paidAt is only ever stamped with evidence.</em></p>`
              : `<p class="pay-clear">No payouts waiting on a transfer.</p>`;

    const recordedRefundsBlock =
        recordedRefundRows === null
            ? `<p class="pay-unavailable">Refund records could not be read, <strong>unavailable</strong>.</p>`
            : recordedRefundRows.length
              ? `<table class="pay-table"><thead><tr>
                    <th scope="col">Case</th><th scope="col">Amount</th><th scope="col">Reason</th><th scope="col">Decided</th>
                 </tr></thead><tbody>${recordedRefundRows
                     .map(
                         (row) => `<tr>
                            <td>${
                                row.caseId
                                    ? `<a href="/cases/${encodeURIComponent(row.caseId)}">${escapeHtml(row.caseId)}</a>`
                                    : "—"
                            }</td>
                            <td>$${row.amountUsd.toFixed(2)}</td>
                            <td>${escapeHtml(row.reason ?? "—")}</td>
                            <td>${escapeHtml(row.createdAt.toISOString().slice(0, 10))}</td>
                         </tr>`
                     )
                     .join("")}</tbody></table>
                 <p class="pay-hint">Decided but not yet issued at the provider. Issue each from the Stripe dashboard; the webhook marks it completed here.</p>`
              : `<p class="pay-clear">No refunds waiting to be issued.</p>`;

    const offersBlock = pausedOffers.length
        ? `<ul class="pay-offer-list">${pausedOffers
              .map(
                  (offer) =>
                      `<li>${chip(offer.offer, "warn")} ${escapeHtml(offer.reason)}<br /><span class="pay-fix">To sell again: ${escapeHtml(offer.unpauseRequires)}</span></li>`
              )
              .join("")}</ul>`
        : `<p class="pay-clear">Every configured paid offer is currently sellable.</p>`;

    const style = `<style>
        .pay-alert { border: 1px solid oklch(70% 0.15 24 / 0.5); background: oklch(70% 0.15 24 / 0.08); border-radius: 10px; padding: 16px; margin-bottom: 24px; }
        .pay-alert ul { margin: 8px 0 0; padding-left: 18px; }
        .pay-alert li { margin: 6px 0; }
        .pay-fix { opacity: 0.75; font-size: 13px; }
        .pay-table { width: 100%; border-collapse: collapse; font-size: 14px; }
        .pay-table th, .pay-table td { text-align: left; padding: 8px 10px; border-bottom: 1px solid oklch(100% 0 0 / 0.08); }
        .pay-table th { font-weight: 600; font-size: 13px; opacity: 0.7; }
        .pay-chip { display: inline-block; border-radius: 6px; padding: 2px 8px; font-size: 12px; font-weight: 600; }
        .pay-chip--danger { background: oklch(70% 0.15 24 / 0.15); color: oklch(80% 0.12 24); }
        .pay-chip--warn { background: oklch(80% 0.13 80 / 0.15); color: oklch(85% 0.12 80); }
        .pay-chip--ok { background: oklch(72% 0.13 162 / 0.15); color: oklch(80% 0.12 162); }
        .pay-chip--muted { background: oklch(100% 0 0 / 0.08); }
        .pay-unavailable { opacity: 0.8; }
        .pay-clear { opacity: 0.7; }
        .pay-hint { font-size: 13px; opacity: 0.65; margin-top: 10px; }
        .pay-dup { padding: 12px 0; border-bottom: 1px solid oklch(100% 0 0 / 0.08); }
        .pay-dup ul { margin: 6px 0; padding-left: 18px; }
        .pay-offer-list { list-style: none; padding: 0; }
        .pay-offer-list li { margin: 10px 0; }
    </style>`;

    return res.send(
        renderPage({
            ...shell,
            body: `${style}
                ${renderHero({
                    eyebrow: "Staff - Money",
                    title: "Payment exceptions",
                    description: `Ordered by financial risk. Stripe is the source of truth for collection; the ledger is the source of truth for fulfillment. Window: last ${lookbackDays} days.`,
                })}
                ${configBlock}
                ${renderSection({
                    title: "1 - Paid but unfulfilled",
                    subtitle: "Money Stripe collected with no completed ledger row.",
                    body: unfulfilledBlock,
                })}
                ${renderSection({
                    title: "2 - Duplicate charges",
                    subtitle: "Cases with more than one paid session, refund liability.",
                    body: duplicatesBlock,
                })}
                ${renderSection({
                    title: "3 - Refunds after release",
                    subtitle: "The developer credit was granted from money that has since been returned.",
                    body: clawbackBlock,
                })}
                ${renderSection({
                    title: "4 - Payouts processing",
                    subtitle: "Approved payouts with no transfer reference yet.",
                    body: payoutsBlock,
                })}
                ${renderSection({
                    title: "5 - Refunds decided, not yet issued",
                    subtitle: "Recorded liabilities waiting on the Stripe dashboard action.",
                    body: recordedRefundsBlock,
                })}
                ${renderSection({
                    title: "Paused offers",
                    subtitle: "Checkouts disabled because they cannot deliver what they charge for.",
                    body: offersBlock,
                })}`,
        })
    );
}
