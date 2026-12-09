import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadOrgBilling } from "@/views/organizations/[slug]/billing";
import { escapeHtml } from "@/utils/render";
import {
    TIER_LABELS,
    WORKROOM_ACTIVITY_DAYS,
} from "@/services/OrganizationService/entitlements";
import {
    type OrgPlanPack,
} from "@/services/Payments/catalog";
import Configuration from "@/Configuration";
import {
    renderOrgHq,
} from "../_shell";
import { orgPageHead, orgSection, orgEmpty } from "../_ui";
import { respondOrgNonView } from "../_context";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { buildActionContext, respondToPage } from "@/actions/_express";
import { startOrgPlanCheckout } from "@/actions/organizations/startOrgPlanCheckout";

const usd = (value: number) =>
    value % 1 === 0 ? `$${value.toFixed(0)}` : `$${value.toFixed(2)}`;

const longDate = (value: Date | string | null | undefined) =>
    value
        ? new Date(value).toLocaleDateString("en-US", {
              year: "numeric",
              month: "long",
              day: "numeric",
          })
        : "—";

const daysUntil = (value: Date | string | null | undefined) => {
    if (!value) return null;
    const diff = new Date(value).getTime() - Date.now();
    return diff > 0 ? Math.ceil(diff / 86_400_000) : 0;
};

/**
 * The single purchase panel.
 *
 * One product, one price, the rate this owner actually pays, resolved on the
 * server. No struck-through figure and no second card to choose from: the buyer
 * is not picking a tier, they are buying the organization plan at the rate their
 * circumstances set. The other rate is stated in a plain line so the schedule is
 * visible without pretending to be an offer.
 */
const purchasePanel = (opts: {
    pack: OrgPlanPack;
    otherPack: OrgPlanPack | null;
    slug: string;
    csrf: string;
    sellable: boolean;
    hasTerm: boolean;
}) => {
    const { pack, otherPack, slug, csrf, sellable, hasTerm } = opts;

    const rateLine =
        pack.appliesTo === "first"
            ? "This is the rate for a first organization."
            : "You already run an organization, so this one is billed at the additional rate.";

    const otherRate =
        otherPack && otherPack.appliesTo !== pack.appliesTo
            ? pack.appliesTo === "first"
                ? `<p class="org-plan__note">Any further organization you start later is ${escapeHtml(usd(otherPack.amountUsd))} a year.</p>`
                : `<p class="org-plan__note">A first organization is ${escapeHtml(usd(otherPack.amountUsd))} a year.</p>`
            : "";

    const button = sellable
        ? `<button class="org-btn org-btn--primary org-plan__cta" type="submit">${hasTerm ? "Add another 12 months" : "Continue to payment"}</button>`
        : `<button class="org-btn org-plan__cta" type="submit" disabled aria-describedby="org-plan-paused">Not on sale yet</button>`;

    return `
        <form class="org-plan" method="post" action="/organizations/${escapeHtml(slug)}/billing">
            <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}" />
            <div class="org-plan__pricing">
                <p class="org-plan__price"><strong>${escapeHtml(usd(pack.amountUsd))}</strong><span class="org-plan__term">a year</span></p>
                <p class="org-plan__rate">${escapeHtml(rateLine)}</p>
                ${otherRate}
            </div>
            <div class="org-plan__detail">
                <ul class="org-plan__list">
                    <li>${escapeHtml(String(pack.seats))} seats, the owner included</li>
                    <li>A public organization page and marketplace listings</li>
                    <li>The organization named on protected deals</li>
                    <li>Knowledge graph and full activity history</li>
                </ul>
                ${hasTerm ? `<p class="org-plan__current">Paying again adds 12 months to the end of your current term rather than replacing it.</p>` : ""}
                ${button}
                <p class="org-plan__terms">One payment for a ${escapeHtml(String(pack.days))}-day term. It does not renew automatically and no card is stored for a future charge.</p>
            </div>
        </form>`;
};

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/organizations/[slug]/billing.ts, including the
    // server-side checkout confirmation.
    const result = await loadOrgBilling(buildViewContext(req));
    if (result.kind !== "view") {
        respondOrgNonView(result, req, res);
        return;
    }
    const {
        org: orgChrome,
        canManageBilling,
        returnOutcome,
        periodEnd,
        pack,
        otherPack,
        planSellable,
        planUnavailableReason,
        receipts,
        seller,
    } = result.envelope.data;
    const { org, csrf, entitlements } = orgChrome;
    const sessionUser = result.envelope.shell.sessionUser;
    const state = entitlements;
    const features = orgChrome.features;

    const failure =
        typeof req.query.error === "string" && req.query.error
            ? `<div class="org-note org-note--warn">${escapeHtml(req.query.error.slice(0, 200))}</div>`
            : "";

    const notice =
        returnOutcome.status === "funded"
            ? `<div class="org-note org-note--ok">Payment confirmed. Your organization plan is active until ${escapeHtml(longDate(periodEnd))}.</div>`
            : returnOutcome.status === "processing"
              ? `<div class="org-note">Your payment is still settling. This page will show the new term once it clears, you do not need to pay again.</div>`
              : returnOutcome.status === "unpaid"
                ? `<div class="org-note org-note--warn">That checkout was not completed, so nothing was charged.</div>`
                : returnOutcome.status === "error"
                  ? `<div class="org-note org-note--warn">We could not confirm that payment automatically. Nothing has been charged twice, contact support with your receipt before paying again.</div>`
                  : "";

    /* ------------------------------------------------------------ current */
    const statusLabel =
        state.isGrandfathered
            ? "Included, permanently"
            : state.status === "active"
              ? "Active"
              : state.status === "grace"
                ? "Payment overdue"
                : state.status === "expired"
                  ? "Ended"
                  : "Free";

    const graceDays = daysUntil(state.graceEndsAt);
    const renewalRow = state.isGrandfathered
        ? "This organization was created before plans existed, so it keeps every paid feature at no cost, permanently."
        : state.status === "active"
          ? `Your term runs to ${escapeHtml(longDate(periodEnd))}. It will not renew automatically, we will email you before it ends.`
          : state.status === "grace"
            ? `Your term ended on ${escapeHtml(longDate(periodEnd))}. Everything keeps working for ${escapeHtml(String(graceDays ?? 0))} more day${graceDays === 1 ? "" : "s"} while you renew.`
            : state.status === "expired"
              ? "Your term has ended. Nothing was deleted, members, documents, listings and activity are all still here, and buying a term switches them back on."
              : `This is a free ${escapeHtml(TIER_LABELS.workroom)}.`;

    const summary = orgSection({
        title: "Plan",
        icon: "settings",
        body: `
            <div class="org-billing__state">
                <div>
                    <span class="org-billing__tier">${escapeHtml(TIER_LABELS[state.tier])}</span>
                    <span class="org-pill${state.isPaid ? " org-pill--ok" : ""}">${escapeHtml(statusLabel)}</span>
                </div>
                <p class="org-billing__renewal">${renewalRow}</p>
                <dl class="org-billing__facts">
                    <div><dt>Seats</dt><dd>${state.seatLimit === null ? "Unlimited" : escapeHtml(String(state.seatLimit))}</dd></div>
                    <div><dt>Activity history</dt><dd>${state.activityRetentionDays === null ? "Full" : `${escapeHtml(String(WORKROOM_ACTIVITY_DAYS))} days`}</dd></div>
                    <div><dt>Public page</dt><dd>${features.includes("org.publicPage") ? "On" : "Not included"}</dd></div>
                </dl>
            </div>`,
    });

    /* --------------------------------------------------------------- plan */
    const pausedNotice = planSellable
        ? ""
        : `<p class="org-note org-note--warn" id="org-plan-paused">Not on sale yet. ${escapeHtml(planUnavailableReason ?? "")}</p>`;

    const planSection = !canManageBilling
        ? orgSection({
              title: "Plan",
              icon: "billing",
              body: orgEmpty({
                  icon: "settings",
                  title: "You cannot change billing",
                  hint: "Ask an owner or admin for the billing capability to see and buy the plan.",
              }),
          })
        : !pack
          ? orgSection({
                title: "Plan",
                icon: "billing",
                body: orgEmpty({
                    icon: "settings",
                    title: "No plan is configured",
                    hint: "The organization plan is not set up on this deployment yet.",
                }),
            })
          : orgSection({
                title: state.isPaid ? "Extend your term" : "Buy the organization plan",
                icon: "billing",
                body: `${pausedNotice}${purchasePanel({
                    pack,
                    otherPack,
                    slug: org.slug,
                    csrf,
                    sellable: planSellable,
                    hasTerm: state.isPaid && !state.isGrandfathered,
                })}`,
            });

    /* ----------------------------------------------------------- receipts */
    const receiptRows = receipts
        .map(
            (row) => `<tr>
                <td>${escapeHtml(longDate(row.createdAt))}</td>
                <td>${escapeHtml(row.amountUsd !== null && row.amountUsd !== undefined ? usd(row.amountUsd) : "—")}</td>
                <td>${escapeHtml(row.status)}</td>
                <td class="org-billing__ref">${escapeHtml(row.providerId)}</td>
            </tr>`,
        )
        .join("");

    const receiptsSection = canManageBilling
        ? orgSection({
              title: "Receipts",
              icon: "documents",
              count: receipts.length,
              body: receipts.length
                  ? `<div class="org-table-wrap"><table class="org-table">
                        <thead><tr><th>Date</th><th>Amount</th><th>Status</th><th>Reference</th></tr></thead>
                        <tbody>${receiptRows}</tbody>
                     </table></div>`
                  : orgEmpty({
                        icon: "documents",
                        title: "No payments yet",
                        hint: "Receipts for organization plan payments appear here.",
                    }),
          })
        : "";

    /* -------------------------------------------------------------- seller */
    const sellerSection = seller
        ? `<p class="org-billing__seller">Sold by ${escapeHtml(seller.legalName)}${
              seller.jurisdiction ? `, ${escapeHtml(seller.jurisdiction)}` : ""
          }. <a href="/legal/imprint">Company details</a> - <a href="/legal/terms">Terms</a></p>`
        : `<p class="org-billing__seller"><a href="/legal/terms">Terms</a></p>`;

    const main = `
        ${orgPageHead({
            eyebrow: "Your plan, what it includes, and every payment made for it",
            title: "Billing",
        })}
        ${failure}
        ${notice}
        ${summary}
        ${planSection}
        ${receiptsSection}
        ${sellerSection}`;

    res.send(
        renderOrgHq({
            org,
            activeSection: "billing",
            sessionUser,
            title: `Billing - ${org.name}`,
            description: "Organization plan, seats and receipts.",
            main,
            csrfToken: csrf,
        }),
    );
}

/**
 * Start checkout for a plan.
 *
 * A plain form POST that ends in a redirect to Stripe, so buying a plan works
 * with JavaScript disabled and cannot be half-completed by a failed fetch. The
 * JSON API at /api/orgs/:orgId/plan/checkout stays for scripted callers.
 */
export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.redirect(
            `/login?redirect=/organizations/${encodeURIComponent(
                String(req.params.slug ?? ""),
            )}/billing`,
        );
    }
    // src/actions/organizations/startOrgPlanCheckout.ts owns the permission
    // and plan checks, the server-side price resolution and the Stripe
    // handoff; /api/orgs/:slug/billing calls the same action.
    respondToPage(
        await startOrgPlanCheckout(buildActionContext(req, session)),
        req,
        res,
    );
}
