import type { TermsViewData } from "@contracts/legal";
// View model for /legal/terms.
//
// Extracted from src/routes/legal/terms.ts in Phase 2 of
// docs/frontend-rebuild-plan.md, and chosen deliberately: Phase 4 ships this
// one page end to end through the Next.js pipeline before any other page work,
// so it is the first one that needs a loader.
//
// The whole point of the extraction shows here. These Terms quote prices, seat
// limits, a plan term and a cutover date, and every one of them is read from
// the catalog and the entitlement config rather than typed into the page — so
// the Terms can never quote a figure the billing page no longer charges. The
// Next.js app may not import those modules (apps/web/AGENTS.md), so they travel
// in the view model instead. A loader that returned only the legal entity would
// hand the rebuilt page nothing but prose and an invitation to hardcode $20.

import { getLegalEntity } from "@/services/LegalEntity";
import { getOrgPlanRateCard } from "@/services/Payments/catalog";
import { getOfferAvailability } from "@/services/Payments/offerAvailability";
import {
    ORGANIZATION_SEAT_LIMIT,
    PLAN_CUTOVER_AT,
    PLAN_GRACE_DAYS,
    TIER_LABELS,
    WORKROOM_SEAT_LIMIT,
} from "@/services/OrganizationService/entitlements";
import type { ViewLoader, ViewResult } from "../_types";

export const TERMS_DESCRIPTION =
    "The rules for using VinDevs: accounts and verification, marketplace listings and the 7-day purchase dispute window, organization plans (a 12-month term that does not auto-renew), refunds and the 14-day consumer right of withdrawal, liability, and governing law.";

export type { TermsPlanRate, TermsViewData } from "@contracts/legal";

export const load: ViewLoader<TermsViewData> = async (
    ctx,
): Promise<ViewResult<TermsViewData>> => {
    const entity = getLegalEntity();
    const orgPlanOffer = getOfferAvailability("org_plan");

    // vindevs.com is not this platform's domain — it appears nowhere else in
    // the codebase — so the legal@ address these Terms once carried sent formal
    // notices nowhere. Same resolution order as imprint.ts: the configured
    // entity first, then the one mailbox this codebase actually uses.
    const noticeEmail =
        entity?.contactEmail ?? entity?.supportEmail ?? "support@vindevs.xyz";

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Terms of Service",
                description: TERMS_DESCRIPTION,
                navActive: "/legal/terms",
                sessionUser: ctx.surface === "api" ? ctx.sessionUser : undefined,
            },
            data: {
                entity,
                noticeEmail,
                planRates: getOrgPlanRateCard().map((pack) => ({
                    amountUsd: pack.amountUsd,
                    days: pack.days,
                    seats: pack.seats,
                    appliesTo: pack.appliesTo,
                })),
                planOnSale: orgPlanOffer.sellable,
                planUnavailableReason: orgPlanOffer.sellable
                    ? null
                    : orgPlanOffer.reason,
                tierLabels: {
                    organization: TIER_LABELS.organization,
                    workroom: TIER_LABELS.workroom,
                },
                seats: {
                    organization: ORGANIZATION_SEAT_LIMIT,
                    workroom: WORKROOM_SEAT_LIMIT,
                },
                planGraceDays: PLAN_GRACE_DAYS,
                planCutoverAt: PLAN_CUTOVER_AT.toISOString(),
                siteUrl: ctx.origin,
            },
        },
    };
};

export default load;
