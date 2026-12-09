// View model for /organizations/:slug/billing.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// This loader WRITES, and deliberately. confirmStripeReturnForOrg settles a
// checkout return on the server rather than trusting the redirect: every other
// paid flow here confirms from browser JavaScript, and that is exactly how a
// paid case once kept reading "awaiting payment" until a second link was
// issued and the same buyer was charged twice. It stays on the read path, and
// the org is re-read afterwards so the page shows the term it just bought.
//
// Which rate applies is resolved here too, from the owner's other
// organizations, never from anything the browser sends.

import { getLegalEntity } from "@/services/LegalEntity";
import {
    getOrgPlanPackFor,
    type OrgPlanPack,
} from "@/services/Payments/catalog";
import { getOfferAvailability } from "@/services/Payments/offerAvailability";
import { confirmStripeReturnForOrg } from "@/services/Payments/stripeReturn";
import { resolveOrgPlanRate } from "@/services/OrganizationService/entitlements";
import { Prisma } from "@/utils/prisma";
import type { ViewLoader, ViewResult } from "../../_types";
import { orgShell, resolveOrgView, type OrgChrome } from "../_org";

export type OrgBillingReceipt = {
    createdAt: Date;
    amountUsd: number | null;
    status: string;
    providerId: string;
};

export type OrgBillingData = {
    org: OrgChrome;
    canManageBilling: boolean;
    /** The outcome of settling a checkout return, if this was one. */
    returnOutcome: Awaited<ReturnType<typeof confirmStripeReturnForOrg>>;
    /** The term's end, re-read after a confirmation. */
    periodEnd: Date | null;
    /** The rate that applies to THIS org, decided server-side. */
    pack: OrgPlanPack | null;
    /** The other rate, shown so the schedule is legible rather than a quote. */
    otherPack: OrgPlanPack | null;
    planSellable: boolean;
    planUnavailableReason: string | null;
    receipts: OrgBillingReceipt[];
    seller: {
        legalName: string;
        jurisdiction: string | null;
    } | null;
};

export const load: ViewLoader<OrgBillingData> = async (
    ctx,
): Promise<ViewResult<OrgBillingData>> => {
    const resolved = await resolveOrgView(ctx);
    if (!resolved.ok) return resolved.result;
    const { org, permissions, entitlements } = resolved.chrome;
    const canManageBilling = permissions.includes("org.billing");

    const returnOutcome = await confirmStripeReturnForOrg({
        query: ctx.query,
        orgId: org.id,
        viewerCanManageBilling: canManageBilling,
    });
    const current =
        returnOutcome.status === "funded"
            ? await Prisma.organization.findUnique({ where: { id: org.id } })
            : org;

    const availability = getOfferAvailability("org_plan");
    const appliesTo = await resolveOrgPlanRate({
        ownerUserId: org.ownerUserId,
        orgId: org.id,
    });

    const receipts = canManageBilling
        ? await Prisma.paymentTransaction.findMany({
              where: { orgId: org.id, type: "org_plan" },
              orderBy: { createdAt: "desc" },
              take: 24,
          })
        : [];

    const entity = getLegalEntity();

    return {
        kind: "view",
        envelope: {
            shell: orgShell(ctx, resolved.context, `Billing - ${org.name}`),
            data: {
                org: resolved.chrome,
                canManageBilling,
                returnOutcome,
                periodEnd:
                    current?.planCurrentPeriodEnd ?? entitlements.expiresAt,
                pack: getOrgPlanPackFor(appliesTo) ?? null,
                otherPack:
                    getOrgPlanPackFor(
                        appliesTo === "first" ? "additional" : "first",
                    ) ?? null,
                planSellable: availability.sellable,
                planUnavailableReason: availability.sellable
                    ? null
                    : availability.reason,
                receipts: receipts.map((row) => ({
                    createdAt: row.createdAt,
                    amountUsd: row.amountUsd ?? null,
                    status: row.status,
                    providerId: row.providerId,
                })),
                seller: entity
                    ? {
                          legalName: entity.legalName,
                          jurisdiction: entity.jurisdiction ?? null,
                      }
                    : null,
            },
        },
    };
};

export default load;
