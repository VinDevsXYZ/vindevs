// View model for /organizations/plans — the public plan comparison.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// The call to action depends on who is reading, which is why this response is
// never shareable. Two rules decide it, and both belong here:
//
// - Only an org the reader can actually pay for is worth pointing them at.
//   resolveOrgPermissions returns nothing for an archived org, so those drop
//   out rather than sending someone to a billing page that refuses them.
// - When nothing is on sale, no button may imply otherwise. The free tier is
//   still real, and that is what the page offers instead.

import {
    listUserOrganizations,
    resolveOrgEntitlementsFrom,
    resolveOrgPermissions,
    TIER_LABELS,
    WORKROOM_SEAT_LIMIT,
} from "@/services/OrganizationService";
import {
    getOrgPlanEntryPack,
    getOrgPlanPackFor,
    getOrgPlanRateCard,
    type OrgPlanPack,
} from "@/services/Payments/catalog";
import { getOfferAvailability } from "@/services/Payments/offerAvailability";
import { PUBLIC_ROBOTS } from "@/utils/internalSurface";
import { absoluteUrl } from "../_context";
import type { ViewLoader, ViewResult } from "../_types";

export const PLANS_PATH = "/organizations/plans";

const usd = (value: number) =>
    value % 1 === 0 ? `$${value.toFixed(0)}` : `$${value.toFixed(2)}`;

export type PlanCta = { href: string; label: string; perPlan?: boolean };

export type OrganizationPlansData = {
    /** The org this reader would extend or upgrade, if any. */
    target: { slug: string; name: string; isPaid: boolean } | null;
    /** Whether the reader belongs to any org at all, and how many. */
    hasAnyOrg: boolean;
    orgCount: number;
    planSellable: boolean;
    planUnavailableReason: string | null;
    rateCard: ReturnType<typeof getOrgPlanRateCard>;
    entryPack: OrgPlanPack | null;
    additionalPack: OrgPlanPack | null;
    paidCta: PlanCta | null;
    freeCta: PlanCta;
    heroCta: PlanCta;
};

export const load: ViewLoader<OrganizationPlansData> = async (
    ctx,
): Promise<ViewResult<OrganizationPlansData>> => {
    const session = ctx.session;
    const rows = session
        ? await listUserOrganizations(session.user.id)
        : [];
    const billable = session
        ? rows.filter(({ org, membership }) =>
              resolveOrgPermissions(membership, org, session.user.id).has(
                  "org.billing",
              ),
          )
        : [];
    const target =
        billable.find(({ org }) => org.id === session?.activeOrgId) ??
        billable[0] ??
        null;

    const availability = getOfferAvailability("org_plan");

    const paidCta: PlanCta | null = target
        ? {
              href: `/organizations/${encodeURIComponent(
                  target.org.slug,
              )}/billing`,
              label: `${
                  resolveOrgEntitlementsFrom(target.org).isPaid
                      ? "Extend"
                      : "Upgrade"
              } ${target.org.name}`,
              perPlan: true,
          }
        : rows.length
          ? null
          : { href: "/organizations/new", label: "Create an organization" };

    const freeCta: PlanCta = rows.length
        ? { href: "/organizations", label: "Your organizations" }
        : {
              href: "/organizations/new",
              label: `Create a free ${TIER_LABELS.workroom}`,
          };

    // The meta description quotes real catalog prices, so a price change in
    // configuration cannot leave a stale number in the search result.
    const rateCard = getOrgPlanRateCard();
    const entryPack = getOrgPlanEntryPack() ?? null;
    const termDays = entryPack?.days ?? 0;
    const prices = rateCard.map((pack) => pack.amountUsd).sort((a, b) => a - b);
    const cheapest = prices[0];
    const dearest = prices[prices.length - 1];
    const priceRange =
        cheapest === undefined || dearest === undefined
            ? ""
            : cheapest === dearest
              ? `${usd(cheapest)} for a ${termDays}-day term. `
              : `${usd(cheapest)} to ${usd(dearest)} for a ${termDays}-day term. `;
    const description = `A ${TIER_LABELS.workroom} is free for up to ${WORKROOM_SEAT_LIMIT} people. The ${TIER_LABELS.organization} plan adds a public page, marketplace listings, org-owned deals and the knowledge graph. ${priceRange}No auto-renewal.`;

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Organization plans",
                description,
                navActive: "/organizations",
                bodyClassName: "org-hq-page",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: {
                    url: absoluteUrl(ctx, PLANS_PATH),
                    description,
                    type: "website",
                    badge: "Plans",
                    // Everything under /organizations is an internal console
                    // and is noindex by default. This one page is genuinely
                    // public: it is readable signed-out and it is what a buyer
                    // is sent to.
                    robots: PUBLIC_ROBOTS,
                    keywords: [
                        "VinDevs organizations",
                        "organization plan pricing",
                        "studio workspace pricing",
                        "team workspace for creators",
                    ],
                },
            },
            data: {
                target: target
                    ? {
                          slug: target.org.slug,
                          name: target.org.name,
                          isPaid: resolveOrgEntitlementsFrom(target.org).isPaid,
                      }
                    : null,
                hasAnyOrg: rows.length > 0,
                orgCount: rows.length,
                planSellable: availability.sellable,
                planUnavailableReason: availability.sellable
                    ? null
                    : availability.reason,
                rateCard,
                entryPack,
                additionalPack: getOrgPlanPackFor("additional") ?? null,
                paidCta,
                freeCta,
                heroCta: availability.sellable ? (paidCta ?? freeCta) : freeCta,
            },
        },
    };
};

export default load;
