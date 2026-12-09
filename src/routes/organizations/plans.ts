import type { Request, Response } from "express";
import { ORG_FEATURE_ROWS } from "@/services/OrganizationService/featureRows";
import { buildViewContext } from "@/views/_context";
import { load as loadOrganizationPlans } from "@/views/organizations/plans";
import {
    resolveOrgEntitlementsFrom,
    ORGANIZATION_SEAT_LIMIT,
    PLAN_CUTOVER_AT,
    PLAN_GRACE_DAYS,
    TIER_LABELS,
    WORKROOM_SEAT_LIMIT,
    type OrgFeature,
} from "@/services/OrganizationService";
import {
    type OrgPlanPack,
} from "@/services/Payments/catalog";
import {
    pausedOfferMessage,
} from "@/services/Payments/offerAvailability";
import { legalEntityByline } from "@/services/LegalEntity";
import {
    renderPage,
    escapeHtml,
} from "@/utils/render";
import {
    ORG_ASSET_VERSION,
} from "./_shell";
import { orgSection } from "./_ui";

/**
 * The pricing page for organizations: what the free Workroom is, what the paid
 * Organization plan adds, what a term costs, and what happens when it ends.
 *
 * Every claim on this page is derived rather than typed. Prices come from the
 * payments catalog, the tier split comes from the entitlement resolver, and the
 * only struck-through price allowed is one resolveOrgPlanComparison hands back,
 * a reference price nobody can buy is a deceptive pricing claim, not a discount.
 */

const PLANS_PATH = "/organizations/plans";

const usd = (value: number) =>
    value % 1 === 0 ? `$${value.toFixed(0)}` : `$${value.toFixed(2)}`;

/** A term is sold in days; only say "months" when the days actually are one. */
const termLabel = (days: number) =>
    days === 365 ? "for 12 months" : `for ${days} days`;

const longDate = (value: Date) =>
    value.toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
    });

export { ORG_FEATURE_ROWS } from "@/services/OrganizationService/featureRows";

/**
 * The two tiers as the resolver actually computes them.
 *
 * The Workroom column is stamped with the cutover instant rather than "now":
 * an org created before PLAN_CUTOVER_AT resolves as grandfathered, which would
 * silently render the free column as if it held everything.
 */
const tierColumns = () => ({
    workroom: resolveOrgEntitlementsFrom({
        tier: "workroom",
        planStatus: "none",
        createdAt: PLAN_CUTOVER_AT,
    }),
    organization: resolveOrgEntitlementsFrom({
        tier: "organization",
        planStatus: "active",
        planCurrentPeriodEnd: new Date(Date.now() + 86_400_000),
        createdAt: PLAN_CUTOVER_AT,
    }),
});

type PlanCta = {
    href: string;
    label: string;
    /** The reader has an organization to buy for, so each card can name its own
     *  plan instead of repeating one generic label twice. */
    perPlan?: boolean;
};

/**
 * `.org-table th` is styled for column headers: uppercase, small and `nowrap`.
 * A row header here carries a sentence, so it must wrap and keep its case.
 * Carried as a class rather than an inline style: inline styles outrank every
 * rule in the stylesheet, which previously made these cells unstylable.
 */
const ROW_HEAD = 'scope="row" class="org-table__rowhead"';

/**
 * The price block: one product, one headline figure, and the rate schedule
 * stated as a fact underneath.
 *
 * There is deliberately no second card to compare against and no struck-through
 * number. Two side-by-side SKUs implied a choice that does not exist, the rate
 * is set by how many organizations you already run, and the server decides it.
 */
const priceBlock = (
    entry: OrgPlanPack,
    additional: OrgPlanPack | null,
    cta: PlanCta | null,
    sellable: boolean,
) => {
    const schedule = additional
        ? `<dl class="org-rate">
               <div class="org-rate__row">
                   <dt>Your first organization</dt>
                   <dd>${escapeHtml(usd(entry.amountUsd))}<span> a year</span></dd>
               </div>
               <div class="org-rate__row">
                   <dt>Each one after that</dt>
                   <dd>${escapeHtml(usd(additional.amountUsd))}<span> a year</span></dd>
               </div>
           </dl>`
        : "";

    return `
        <div class="org-price">
            <div class="org-price__lead">
                <p class="org-price__figure">
                    <strong>${escapeHtml(usd(entry.amountUsd))}</strong>
                    <span class="org-price__term">${escapeHtml(termLabel(entry.days))}</span>
                </p>
                <p class="org-price__claim">${escapeHtml(entry.eligibilityNote ?? "")}</p>
                ${
                    cta && sellable
                        ? `<a class="org-btn org-btn--primary org-price__cta" href="${escapeHtml(cta.href)}">${escapeHtml(cta.label)}</a>`
                        : ""
                }
                <p class="org-price__terms">One payment for a ${escapeHtml(String(entry.days))}-day term, taken on your organization's billing page. It does not renew automatically and no card is stored for a future charge.</p>
            </div>
            <div class="org-price__aside">
                ${schedule}
                <ul class="org-price__list">
                    <li>${escapeHtml(String(entry.seats))} seats, the owner included</li>
                    <li>A public page anyone can visit</li>
                    <li>Marketplace listings under the organization</li>
                    <li>The organization named on protected deals</li>
                    <li>Knowledge graph and full activity history</li>
                </ul>
            </div>
        </div>`;
};

export async function GET(req: Request, res: Response) {
    // The CTA depends on who is reading, so this response is never shareable.
    res.setHeader("Cache-Control", "no-store, private");
    // Reads and the CTA decision live in src/views/organizations/plans.ts.
    const result = await loadOrganizationPlans(buildViewContext(req));
    if (result.kind !== "view") {
        return res.status(500).send("Plans unavailable.");
    }
    const {
        target,
        orgCount,
        planSellable,
        planUnavailableReason,
        rateCard,
        entryPack,
        additionalPack,
        paidCta,
        freeCta,
        heroCta,
    } = result.envelope.data;
    const { shell } = result.envelope;
    const columns = tierColumns();
    const availability = {
        sellable: planSellable,
        reason: planUnavailableReason ?? "",
    };
    const cardCta = availability.sellable ? paidCta : null;

    const noBillingNote =
        availability.sellable && !target && orgCount
            ? `<div class="org-note">You are in ${orgCount === 1 ? "an organization" : `${orgCount} organizations`} but do not hold the billing capability in ${orgCount === 1 ? "it" : "any of them"}. An owner or admin can buy a term from the organization's billing page.</div>`
            : "";

    const pausedNote = availability.sellable
        ? ""
        : `<div class="org-note org-note--warn">${escapeHtml(pausedOfferMessage("org_plan") ?? "")}</div>`;

    /* --------------------------------------------------------------- hero */
    const termDays = entryPack?.days ?? 0;
    const heroFacts = [
        {
            value: String(WORKROOM_SEAT_LIMIT),
            label: `People in a free ${TIER_LABELS.workroom}`,
        },
        {
            value: String(ORGANIZATION_SEAT_LIMIT),
            label: `People on the ${TIER_LABELS.organization} plan`,
        },
        { value: `${termDays} days`, label: "One term, then it simply ends" },
        { value: "None", label: "Cards stored for a future charge" },
    ]
        .map(
            (fact) =>
                `<div class="org-lede__fact"><dt>${escapeHtml(fact.label)}</dt><dd>${escapeHtml(fact.value)}</dd></div>`,
        )
        .join("");

    // Deliberately not .org-hero: that component carries an image banner, and
    // with no image to show it rendered an empty gradient whose hard bottom edge
    // sliced straight through the heading. A marketing page opens on type, not
    // on a decorative band.
    const hero = `
        <header class="org-lede">
            <p class="org-lede__eyebrow">Organizations</p>
            <h1 class="org-lede__title">${escapeHtml(TIER_LABELS.workroom)} or ${escapeHtml(TIER_LABELS.organization)}</h1>
            <p class="org-lede__sub">A ${escapeHtml(TIER_LABELS.workroom)} is free and stays free: your team, your projects, your documents. The ${escapeHtml(TIER_LABELS.organization)} plan is what gives the organization a public and commercial existence, a page anyone can visit, listings, and deals in its name.</p>
            <div class="org-lede__actions">
                <a class="org-btn org-btn--primary" href="${escapeHtml(heroCta.href)}">${escapeHtml(heroCta.label)}</a>
                <a class="org-btn org-btn--quiet" href="#compare">See the full comparison</a>
            </div>
            <dl class="org-lede__facts">${heroFacts}</dl>
        </header>`;

    /* --------------------------------------------------------------- plan */
    const planSection = entryPack
        ? orgSection({
              title: `${TIER_LABELS.organization} plan`,
              icon: "billing",
              body: `${pausedNote}${noBillingNote}${priceBlock(
                  entryPack,
                  additionalPack,
                  cardCta,
                  availability.sellable,
              )}`,
          })
        : "";

    /* ---------------------------------------------------------- comparison */
    const featureRows = (Object.keys(ORG_FEATURE_ROWS) as OrgFeature[])
        .map((feature) => {
            const row = ORG_FEATURE_ROWS[feature];
            const free = columns.workroom.features.has(feature)
                ? "Included"
                : row.workroom;
            const paid = columns.organization.features.has(feature)
                ? (row.paid ?? "Included")
                : "Not included";
            return `<tr>
                <th ${ROW_HEAD}>${escapeHtml(row.label)}</th>
                <td data-col="${escapeHtml(TIER_LABELS.workroom)}">${escapeHtml(free)}</td>
                <td data-col="${escapeHtml(TIER_LABELS.organization)}">${escapeHtml(paid)}</td>
            </tr>`;
        })
        .join("");

    const compareSection = orgSection({
        title: "What each tier includes",
        icon: "settings",
        body: `
            <div class="org-billing__state">
                <p class="org-billing__renewal">Both tiers share the same workspace. What the paid plan adds is the organization's public and commercial existence.</p>
                <div class="org-table-wrap">
                    <table class="org-table">
                        <thead>
                            <tr>
                                <th scope="col">Capability</th>
                                <th scope="col">${escapeHtml(TIER_LABELS.workroom)} (free)</th>
                                <th scope="col">${escapeHtml(TIER_LABELS.organization)}</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <th ${ROW_HEAD}>Projects, workspaces, documents and boards</th>
                                <td data-col="${escapeHtml(TIER_LABELS.workroom)}">Included</td>
                                <td data-col="${escapeHtml(TIER_LABELS.organization)}">Included</td>
                            </tr>
                            <tr>
                                <th ${ROW_HEAD}>Members, roles and permissions</th>
                                <td data-col="${escapeHtml(TIER_LABELS.workroom)}">Included</td>
                                <td data-col="${escapeHtml(TIER_LABELS.organization)}">Included</td>
                            </tr>
                            <tr>
                                <th ${ROW_HEAD}>People</th>
                                <td data-col="${escapeHtml(TIER_LABELS.workroom)}">Up to ${escapeHtml(String(columns.workroom.seatLimit ?? WORKROOM_SEAT_LIMIT))}</td>
                                <td data-col="${escapeHtml(TIER_LABELS.organization)}">Up to ${escapeHtml(String(columns.organization.seatLimit ?? ORGANIZATION_SEAT_LIMIT))}</td>
                            </tr>
                            ${featureRows}
                        </tbody>
                    </table>
                </div>
            </div>`,
    });

    /* ------------------------------------------------------------- ending */
    const endingSection = orgSection({
        title: "When a term ends",
        icon: "activity",
        body: `
            <div class="org-billing__state">
                <p class="org-billing__renewal">A term runs for the days you paid for and then stops. There is no renewal charge because there is no stored card to charge: you buy the next term when you want one, and paying again while a term is still running adds to the end of it rather than replacing it.</p>
                <p class="org-billing__renewal">For ${PLAN_GRACE_DAYS} days after a term ends everything keeps working while you decide. After that the organization becomes a ${escapeHtml(TIER_LABELS.workroom)} again: the public page and discovery switch off, while members, documents, listings and activity all stay exactly where they are. Buying another term switches them back on.</p>
                <p class="org-billing__renewal">Organizations created before ${escapeHtml(longDate(PLAN_CUTOVER_AT))} keep every paid feature permanently, at no cost, with no seat ceiling. Plans arrived after those organizations did, so nothing is taken away from them.</p>
            </div>`,
    });

    const byline = legalEntityByline();
    const seller = `<p class="org-billing__seller">${
        byline ? `Sold by ${escapeHtml(byline)}. ` : ""
    }<a href="/legal/terms">Terms</a> - <a href="/legal/imprint">Company details</a></p>`;

    const main = `
        ${hero}
        ${planSection}
        <div id="compare">${compareSection}</div>
        ${endingSection}
        ${seller}`;

    res.send(
        renderPage({
            ...shell,
            // The org surface's own stylesheet, minus the section rail: this
            // page belongs to no single organization.
            body: `
                <link rel="stylesheet" href="/ux/org-hq.css?v=${ORG_ASSET_VERSION}" />
                <div class="org-hq">
                    <div class="hq-main">${main}</div>
                </div>`,
        }),
    );
}
